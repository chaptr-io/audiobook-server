import { and, asc, eq, gt } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import {
  books,
  listeningSessions,
  progress,
  readingProgress,
  type UserHardcoverBookRow,
  type UserHardcoverSettingsRow,
  userBookRatings,
  userHardcoverBooks,
  userHardcoverSettings,
} from '../../db/schema';
import {
  computeHardcoverProgressPayload,
  HARDCOVER_STATUS,
  HardcoverApiError,
  type HardcoverClient,
  type HardcoverStatusId,
  isHardcoverBookNotFoundError,
} from '../../lib/hardcover';
import { canAccessBook } from '../../lib/permissions';
import { computeSingleProgressTrackOffset } from '../../lib/progress-offset';
import { loadUserAuthContext } from './auth-settings';
import {
  getBookMapping,
  isHardcoverSyncUpToDate,
  recoverDeletedHardcoverMapping,
  resolveOrCreateMapping,
  serializeHardcoverMapping,
  type SyncBookResult,
} from './mapping';

export interface HardcoverLibrarySyncDeps {
  db: AppDatabase;
  getClientForUser: (
    userId: string
  ) => { client: HardcoverClient; settings: UserHardcoverSettingsRow } | null;
  withBookLock: <T>(key: string, fn: () => Promise<T>) => Promise<T>;
}

export async function syncHardcoverBook(
  deps: HardcoverLibrarySyncDeps,
  userId: string,
  bookId: string,
  opts?: {
    force?: boolean;
    skipIfUnchanged?: boolean;
    signal?: AbortSignal;
    trackOffsetSec?: number;
    onStage?: (stage: string) => void;
  }
): Promise<SyncBookResult> {
  const { db } = deps;
  return deps.withBookLock(`${userId}:${bookId}`, async () => {
    const resolved = deps.getClientForUser(userId);
    if (!resolved) {
      return {
        status: 'failed',
        message: 'Hardcover is not connected',
        mapping: null,
        isAuthError: true,
      };
    }
    const { client, settings } = resolved;

    const book = db
      .select({
        id: books.id,
        title: books.title,
        author: books.author,
        asin: books.asin,
        isbn: books.isbn,
        durationSec: books.durationSec,
        libraryId: books.libraryId,
        explicit: books.explicit,
        missingAt: books.missingAt,
        trashedAt: books.trashedAt,
      })
      .from(books)
      .where(eq(books.id, bookId))
      .get();

    if (!book) {
      return { status: 'failed', message: 'Book not found', mapping: null };
    }

    const auth = loadUserAuthContext(db, userId);
    if (!auth || !canAccessBook(auth, book) || (book.trashedAt !== null && auth.role !== 'admin')) {
      return { status: 'skipped', message: 'Book is not accessible', mapping: null };
    }

    const prog = db
      .select()
      .from(progress)
      .where(and(eq(progress.userId, userId), eq(progress.bookId, bookId)))
      .get();

    const readingProg =
      !prog || (book.durationSec ?? 0) <= 0
        ? db
            .select()
            .from(readingProgress)
            .where(and(eq(readingProgress.userId, userId), eq(readingProgress.bookId, bookId)))
            .all()
            .sort(
              (a, b) =>
                b.fraction - a.fraction || b.serverUpdatedAt.localeCompare(a.serverUpdatedAt)
            )[0]
        : undefined;

    if (!prog && (!readingProg || readingProg.fraction <= 0)) {
      return {
        status: 'skipped',
        message: 'No listening or reading progress yet',
        mapping: getBookMapping(db, userId, bookId),
      };
    }

    const rawDurationSec = Math.max(0, book.durationSec || 0);
    const useReadingFallback =
      rawDurationSec <= 0 && Boolean(readingProg && readingProg.fraction > 0);
    const offsetSec = prog
      ? opts?.trackOffsetSec !== undefined
        ? opts.trackOffsetSec
        : computeSingleProgressTrackOffset(db, prog)
      : 0;
    const overallPositionSec = useReadingFallback
      ? Math.round(Math.min(1, Math.max(0, readingProg!.fraction)) * 10_000)
      : prog
        ? Math.max(0, offsetSec + prog.positionSec)
        : 0;
    const durationSec = useReadingFallback ? 10_000 : rawDurationSec;
    const isFinished = Boolean(prog?.isFinished);
    const finishedAt = prog?.finishedAt ?? null;
    const percent = isFinished
      ? 100
      : durationSec > 0
        ? (overallPositionSec / durationSec) * 100
        : 0;

    if (
      !opts?.force &&
      !isFinished &&
      (durationSec > 0 ? percent < settings.minProgressPercent : overallPositionSec < 60)
    ) {
      return {
        status: 'skipped',
        message: `Below ${settings.minProgressPercent}% minimum progress threshold`,
        mapping: getBookMapping(db, userId, bookId),
      };
    }

    const shouldSkipUnchanged = opts?.skipIfUnchanged ?? !opts?.force;
    if (shouldSkipUnchanged) {
      const existingRow = db
        .select()
        .from(userHardcoverBooks)
        .where(and(eq(userHardcoverBooks.userId, userId), eq(userHardcoverBooks.bookId, bookId)))
        .get();
      if (existingRow) {
        const ratingRow = db
          .select({ rating: userBookRatings.rating, review: userBookRatings.review })
          .from(userBookRatings)
          .where(and(eq(userBookRatings.userId, userId), eq(userBookRatings.bookId, bookId)))
          .get();
        if (
          isHardcoverSyncUpToDate(existingRow, {
            overallPositionSec,
            isFinished,
            rating: ratingRow?.rating ?? null,
            review: ratingRow?.review ?? null,
            syncReviews: resolved.settings.syncReviews,
          })
        ) {
          return {
            status: 'skipped',
            message: 'Already up to date',
            mapping: serializeHardcoverMapping(existingRow),
          };
        }
      }
    }

    let mapping: UserHardcoverBookRow | null = null;
    try {
      mapping = await resolveOrCreateMapping(db, userId, client, book, {
        minMatchConfidence: settings.minMatchConfidence,
        signal: opts?.signal,
        onStage: opts?.onStage,
      });
      if (!mapping) {
        return {
          status: 'skipped',
          message: 'No confident Hardcover match found (match manually on Book Detail)',
          mapping: null,
        };
      }

      let attemptedBookRecovery = false;
      while (true) {
        const activeMapping = mapping;
        const hadCachedIds = Boolean(
          activeMapping.hardcoverUserBookId || activeMapping.hardcoverReadId
        );

        // Always inspect remote user_book state before writing to preserve DNF status,
        // avoid regressing higher remote progress, and create new re-reads for completed books.
        opts?.onStage?.('Checking Hardcover shelf…');
        const remote = await client.getUserBook(activeMapping.hardcoverBookId, {
          signal: opts?.signal,
          onStatus: opts?.onStage,
          stepLabel: 'Checking Hardcover shelf',
        });

        let remoteUserBookId: number | null = remote ? remote.id : null;
        let remoteReadId: number | null = null;

        const REREAD_GRACE_MS = 24 * 60 * 60 * 1000;
        const isRereadOfCompletedBook = (
          remoteBook: NonNullable<typeof remote> | null | undefined
        ): boolean => {
          if (!remoteBook || isFinished) return false;
          const completed =
            remoteBook.latestRead?.finishedAt != null ||
            remoteBook.statusId === HARDCOVER_STATUS.READ;
          if (!completed) return false;
          if (!activeMapping.lastSyncedFinished) return true;
          // Finished through this server: treat restarting >24h later as a re-read,
          // and within 24h as undoing an accidental finish.
          if (activeMapping.lastSyncedAt) {
            const syncedMs = Date.parse(activeMapping.lastSyncedAt);
            if (Number.isFinite(syncedMs)) {
              return Date.now() - syncedMs > REREAD_GRACE_MS;
            }
          }
          if (remoteBook.latestRead?.finishedAt) {
            const finishedMs = Date.parse(`${remoteBook.latestRead.finishedAt}T23:59:59Z`);
            if (Number.isFinite(finishedMs)) {
              return Date.now() - finishedMs > REREAD_GRACE_MS;
            }
          }
          return false;
        };

        let isReread = false;
        if (remote) {
          if (remote.statusId === HARDCOVER_STATUS.DNF && !opts?.force) {
            return {
              status: 'skipped',
              message: 'Book is marked Did Not Finish on Hardcover (use force sync to override)',
              mapping: serializeHardcoverMapping(activeMapping),
            };
          }

          if (isRereadOfCompletedBook(remote)) {
            // Re-read policy: do NOT overwrite a historical completed read; insert a new read row.
            isReread = true;
            remoteReadId = null;
          } else if (
            !opts?.force &&
            !isFinished &&
            remote.latestRead &&
            !remote.latestRead.finishedAt
          ) {
            let remotePct: number | null = null;
            const audioDenom =
              activeMapping.editionAudioSeconds && activeMapping.editionAudioSeconds > 0
                ? activeMapping.editionAudioSeconds
                : durationSec;
            if (remote.latestRead.progressSeconds != null && audioDenom > 0) {
              remotePct = (remote.latestRead.progressSeconds / audioDenom) * 100;
            } else if (
              remote.latestRead.progressPages != null &&
              activeMapping.editionPages &&
              activeMapping.editionPages > 0
            ) {
              remotePct = (remote.latestRead.progressPages / activeMapping.editionPages) * 100;
            }
            if (remotePct !== null && remotePct > percent + 1) {
              return {
                status: 'skipped',
                message: 'Remote Hardcover progress is further ahead (use force sync to override)',
                mapping: serializeHardcoverMapping(activeMapping),
              };
            }
            remoteReadId = remote.latestRead.id;
          } else if (remote.latestRead) {
            remoteReadId = remote.latestRead.id;
          }
        }

        const payload = computeHardcoverProgressPayload({
          overallPositionSec,
          durationSec,
          isFinished,
          finishedAt,
          editionAudioSeconds: activeMapping.editionAudioSeconds,
          editionPages: activeMapping.editionPages,
        });

        const buildProgressMetrics = (
          latestRead: NonNullable<typeof remote>['latestRead'] | undefined
        ): { progressSeconds?: number | null; progressPages?: number | null } => {
          const metrics: { progressSeconds?: number | null; progressPages?: number | null } = {
            ...(payload.progressSeconds !== undefined
              ? { progressSeconds: payload.progressSeconds }
              : {}),
            ...(payload.progressPages !== undefined
              ? { progressPages: payload.progressPages }
              : {}),
          };
          if (remoteReadId != null && latestRead) {
            if (payload.progressSeconds !== undefined && latestRead.progressPages != null) {
              metrics.progressPages = null;
            } else if (payload.progressPages !== undefined && latestRead.progressSeconds != null) {
              metrics.progressSeconds = null;
            }
          }
          return metrics;
        };

        const resolveNewReadStartedAt = (
          reread: boolean,
          previousFinishedAt?: string | null
        ): string => {
          const todayIso = new Date().toISOString().slice(0, 10);
          const rereadAfter = reread
            ? (activeMapping.lastSyncedAt ??
              (previousFinishedAt ? `${previousFinishedAt}T23:59:59.999Z` : null))
            : null;
          const earliest = db
            .select({ startedAt: listeningSessions.startedAt })
            .from(listeningSessions)
            .where(
              rereadAfter
                ? and(
                    eq(listeningSessions.userId, userId),
                    eq(listeningSessions.bookId, bookId),
                    gt(listeningSessions.startedAt, rereadAfter)
                  )
                : and(eq(listeningSessions.userId, userId), eq(listeningSessions.bookId, bookId))
            )
            .orderBy(asc(listeningSessions.startedAt))
            .get();
          const candidate =
            earliest?.startedAt && /^\d{4}-\d{2}-\d{2}/.test(earliest.startedAt)
              ? earliest.startedAt.slice(0, 10)
              : todayIso;
          if (payload.finishedAt && candidate > payload.finishedAt) {
            return payload.finishedAt;
          }
          return candidate;
        };

        const localRatingRow = db
          .select()
          .from(userBookRatings)
          .where(and(eq(userBookRatings.userId, userId), eq(userBookRatings.bookId, bookId)))
          .get();
        let effectiveLocalRating: number | null = localRatingRow?.rating ?? null;
        let effectiveLocalReview: string | null = localRatingRow?.review ?? null;

        const shouldPullRemoteRating =
          remote?.rating != null &&
          (effectiveLocalRating === null ||
            (remote.rating !== activeMapping.lastSyncedRating &&
              effectiveLocalRating === activeMapping.lastSyncedRating));

        const shouldPullRemoteReview =
          Boolean(settings.syncReviews) &&
          remote?.reviewRaw != null &&
          (effectiveLocalReview === null ||
            (remote.reviewRaw !== activeMapping.lastSyncedReview &&
              effectiveLocalReview === activeMapping.lastSyncedReview));

        if (shouldPullRemoteRating || shouldPullRemoteReview) {
          const pullNowIso = new Date().toISOString();
          const nextPulledRating = shouldPullRemoteRating ? remote!.rating : effectiveLocalRating;
          const nextPulledReview = shouldPullRemoteReview
            ? remote!.reviewRaw
            : effectiveLocalReview;
          db.insert(userBookRatings)
            .values({
              userId,
              bookId,
              rating: nextPulledRating,
              review: nextPulledReview,
              createdAt: localRatingRow?.createdAt ?? pullNowIso,
              updatedAt: pullNowIso,
            })
            .onConflictDoUpdate({
              target: [userBookRatings.userId, userBookRatings.bookId],
              set: {
                rating: nextPulledRating,
                review: nextPulledReview,
                updatedAt: pullNowIso,
              },
            })
            .run();
          effectiveLocalRating = nextPulledRating;
          effectiveLocalReview = nextPulledReview;
        }

        const ratingToPush =
          effectiveLocalRating !== activeMapping.lastSyncedRating &&
          (effectiveLocalRating !== null || activeMapping.lastSyncedRating !== null)
            ? effectiveLocalRating
            : undefined;

        const reviewToPush =
          Boolean(settings.syncReviews) &&
          effectiveLocalReview !== activeMapping.lastSyncedReview &&
          (effectiveLocalReview !== null || activeMapping.lastSyncedReview !== null)
            ? effectiveLocalReview
            : undefined;

        const performUpsert = async (
          targetUserBookId: number | null,
          targetReadId: number | null,
          latestRead: NonNullable<typeof remote>['latestRead'] | undefined
        ) => {
          const metrics = buildProgressMetrics(latestRead);

          if (targetUserBookId != null && targetReadId != null) {
            // Update the existing read first (including finished_at) before updating
            // user_book status_id so transitioning to READ does not cause Hardcover
            // to auto-create a duplicate finished read.
            opts?.onStage?.('Updating reading progress…');
            const readId = await client.upsertUserBookRead(
              {
                userBookId: targetUserBookId,
                existingReadId: targetReadId,
                editionId: activeMapping.hardcoverEditionId,
                ...metrics,
                finishedAt: payload.finishedAt ?? null,
              },
              {
                signal: opts?.signal,
                onStatus: opts?.onStage,
                stepLabel: 'Updating reading progress',
              }
            );

            opts?.onStage?.('Updating Hardcover status…');
            const userBookId = await client.upsertUserBook(
              {
                existingUserBookId: targetUserBookId,
                bookId: activeMapping.hardcoverBookId,
                editionId: activeMapping.hardcoverEditionId,
                statusId: payload.statusId,
                ...(ratingToPush !== undefined ? { rating: ratingToPush } : {}),
                ...(reviewToPush !== undefined ? { reviewRaw: reviewToPush } : {}),
              },
              {
                signal: opts?.signal,
                onStatus: opts?.onStage,
                stepLabel: 'Updating Hardcover status',
              }
            );
            return { userBookId, readId };
          }

          opts?.onStage?.('Updating Hardcover status…');
          const userBookId = await client.upsertUserBook(
            {
              existingUserBookId: targetUserBookId,
              bookId: activeMapping.hardcoverBookId,
              editionId: activeMapping.hardcoverEditionId,
              statusId: payload.statusId,
              ...(ratingToPush !== undefined ? { rating: ratingToPush } : {}),
              ...(reviewToPush !== undefined ? { reviewRaw: reviewToPush } : {}),
            },
            {
              signal: opts?.signal,
              onStatus: opts?.onStage,
              stepLabel: 'Updating Hardcover status',
            }
          );

          // Hardcover's insert_user_book / update_user_book automatically creates a
          // user_book_read row when setting status_id to CURRENTLY_READING or READ.
          // Re-fetch to adopt any newly auto-created read instead of inserting a duplicate.
          let effectiveReadId: number | null = targetReadId;
          if (effectiveReadId == null) {
            const afterUpsert = await client.getUserBook(activeMapping.hardcoverBookId, {
              signal: opts?.signal,
              onStatus: opts?.onStage,
              stepLabel: 'Checking Hardcover shelf',
            });
            const autoCreatedRead = afterUpsert?.latestRead;
            if (autoCreatedRead && autoCreatedRead.id !== latestRead?.id) {
              effectiveReadId = autoCreatedRead.id;
            }
          }

          const startedAtForWrite = resolveNewReadStartedAt(isReread, latestRead?.finishedAt);
          opts?.onStage?.('Updating reading progress…');
          const readId = await client.upsertUserBookRead(
            {
              userBookId,
              existingReadId: effectiveReadId,
              editionId: activeMapping.hardcoverEditionId,
              ...metrics,
              startedAt: startedAtForWrite,
              finishedAt: payload.finishedAt ?? null,
            },
            {
              signal: opts?.signal,
              onStatus: opts?.onStage,
              stepLabel: 'Updating reading progress',
            }
          );
          return { userBookId, readId };
        };

        let userBookId: number;
        let readId: number;
        try {
          const result = await performUpsert(remoteUserBookId, remoteReadId, remote?.latestRead);
          userBookId = result.userBookId;
          readId = result.readId;
        } catch (upsertErr) {
          if (isHardcoverBookNotFoundError(upsertErr)) {
            if (!attemptedBookRecovery) {
              attemptedBookRecovery = true;
              const recovered = await recoverDeletedHardcoverMapping(
                db,
                userId,
                client,
                book,
                activeMapping,
                {
                  minMatchConfidence: settings.minMatchConfidence,
                  signal: opts?.signal,
                  onStage: opts?.onStage,
                }
              );
              if (recovered) {
                mapping = recovered;
                continue;
              }
            }
            throw new HardcoverApiError(
              'This Hardcover book appears to have been merged or deleted — use Change match to relink.'
            );
          }

          const canRetryStaleIds =
            upsertErr instanceof HardcoverApiError &&
            !upsertErr.isAuthError &&
            !upsertErr.isRateLimited &&
            !upsertErr.isTransient &&
            (hadCachedIds || remoteUserBookId != null || remoteReadId != null);
          if (!canRetryStaleIds) throw upsertErr;

          opts?.onStage?.('Refreshing Hardcover shelf state…');
          const refreshed = await client.getUserBook(activeMapping.hardcoverBookId, {
            signal: opts?.signal,
            onStatus: opts?.onStage,
            stepLabel: 'Refreshing Hardcover shelf',
          });
          remoteUserBookId = refreshed ? refreshed.id : null;
          isReread = isRereadOfCompletedBook(refreshed);
          remoteReadId = refreshed && !isReread ? (refreshed.latestRead?.id ?? null) : null;
          const retried = await performUpsert(
            remoteUserBookId,
            remoteReadId,
            refreshed?.latestRead
          );
          userBookId = retried.userBookId;
          readId = retried.readId;
        }

        const nowIso = new Date().toISOString();
        const mappingId = activeMapping.id;
        const expectedHardcoverBookId = activeMapping.hardcoverBookId;
        db.transaction((tx) => {
          tx.update(userHardcoverBooks)
            .set({
              hardcoverUserBookId: userBookId,
              hardcoverReadId: readId,
              lastSyncedPositionSec: overallPositionSec,
              lastSyncedFinished: isFinished,
              ...(ratingToPush !== undefined || shouldPullRemoteRating
                ? { lastSyncedRating: effectiveLocalRating }
                : {}),
              ...(reviewToPush !== undefined || shouldPullRemoteReview
                ? { lastSyncedReview: effectiveLocalReview }
                : {}),
              lastSyncedAt: nowIso,
              lastError: null,
            })
            .where(
              and(
                eq(userHardcoverBooks.id, mappingId),
                eq(userHardcoverBooks.hardcoverBookId, expectedHardcoverBookId)
              )
            )
            .run();

          tx.update(userHardcoverSettings)
            .set({
              lastSyncedAt: nowIso,
              lastError: null,
            })
            .where(eq(userHardcoverSettings.userId, userId))
            .run();
        });

        const updated = getBookMapping(db, userId, bookId);
        const label = isFinished
          ? 'Marked as Read on Hardcover'
          : `Synced ${Math.round(percent)}% to Hardcover`;
        return { status: 'succeeded', message: label, mapping: updated };
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      const isAuthError = err instanceof HardcoverApiError && err.isAuthError;
      const msg =
        err instanceof HardcoverApiError ? err.message : 'Hardcover sync failed unexpectedly';
      db.transaction((tx) => {
        if (mapping && !isAuthError) {
          tx.update(userHardcoverBooks)
            .set({ lastError: msg })
            .where(
              and(
                eq(userHardcoverBooks.id, mapping.id),
                eq(userHardcoverBooks.hardcoverBookId, mapping.hardcoverBookId)
              )
            )
            .run();
        }
        tx.update(userHardcoverSettings)
          .set({ lastError: msg })
          .where(eq(userHardcoverSettings.userId, userId))
          .run();
      });

      return {
        status: 'failed',
        message: msg,
        mapping: getBookMapping(db, userId, bookId),
        ...(isAuthError ? { isAuthError: true } : {}),
      };
    }
  });
}

export async function syncBookRatingToHardcover(
  deps: HardcoverLibrarySyncDeps,
  userId: string,
  bookId: string,
  patch: { rating?: number | null; review?: string | null }
): Promise<void> {
  const { db } = deps;
  try {
    await deps.withBookLock(`${userId}:${bookId}`, async () => {
      try {
        const resolved = deps.getClientForUser(userId);
        if (!resolved || !resolved.settings.enabled) return;

        const hasRatingUpdate = patch.rating !== undefined;
        const hasReviewUpdate = resolved.settings.syncReviews && patch.review !== undefined;
        if (!hasRatingUpdate && !hasReviewUpdate) return;

        const mapping = db
          .select()
          .from(userHardcoverBooks)
          .where(and(eq(userHardcoverBooks.userId, userId), eq(userHardcoverBooks.bookId, bookId)))
          .get();
        if (!mapping) return;

        const { client } = resolved;
        let existingUserBookId = mapping.hardcoverUserBookId ?? null;
        if (!existingUserBookId) {
          const remote = await client.getUserBook(mapping.hardcoverBookId);
          existingUserBookId = remote?.id ?? null;
        }

        const isOnlyClearing =
          (!hasRatingUpdate || patch.rating === null) &&
          (!hasReviewUpdate || patch.review === null);
        // Avoid creating a brand new Hardcover shelf entry just to clear a null rating/review.
        if (!existingUserBookId && isOnlyClearing) {
          return;
        }

        let initialStatusId: HardcoverStatusId | undefined;
        if (!existingUserBookId) {
          const prog = db
            .select({
              isFinished: progress.isFinished,
              trackId: progress.trackId,
              positionSec: progress.positionSec,
            })
            .from(progress)
            .where(and(eq(progress.userId, userId), eq(progress.bookId, bookId)))
            .get();
          const overallPosSec = prog
            ? computeSingleProgressTrackOffset(db, { bookId, trackId: prog.trackId }) +
              Math.max(0, prog.positionSec)
            : 0;
          initialStatusId = prog?.isFinished
            ? HARDCOVER_STATUS.READ
            : overallPosSec > 0
              ? HARDCOVER_STATUS.CURRENTLY_READING
              : HARDCOVER_STATUS.WANT_TO_READ;
        }

        const userBookId = await client.upsertUserBook({
          existingUserBookId,
          bookId: mapping.hardcoverBookId,
          editionId: mapping.hardcoverEditionId,
          ...(initialStatusId !== undefined ? { statusId: initialStatusId } : {}),
          ...(hasRatingUpdate ? { rating: patch.rating } : {}),
          ...(hasReviewUpdate ? { reviewRaw: patch.review } : {}),
        });

        const nowIso = new Date().toISOString();
        db.update(userHardcoverBooks)
          .set({
            hardcoverUserBookId: userBookId,
            ...(hasRatingUpdate ? { lastSyncedRating: patch.rating } : {}),
            ...(hasReviewUpdate ? { lastSyncedReview: patch.review } : {}),
            updatedAt: nowIso,
          })
          .where(
            and(
              eq(userHardcoverBooks.id, mapping.id),
              eq(userHardcoverBooks.hardcoverBookId, mapping.hardcoverBookId)
            )
          )
          .run();
      } catch {
        // Non-blocking: local rating/review is already persisted; ignore transient Hardcover errors.
      }
    });
  } catch {
    // Non-blocking: ignore shutdown/lock errors on fire-and-forget rating syncs.
  }
}
