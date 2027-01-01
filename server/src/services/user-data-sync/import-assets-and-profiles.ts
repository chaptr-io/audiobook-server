import { eq } from 'drizzle-orm';
import { authors, bookEbookAlignments, bookEbooks, series } from '../../db/schema';
import { inspectLocalAuthorImage, inspectLocalBookCover } from '../user-data-sync-assets';
import type { ImportExtendedContext } from '../user-data-sync-catalog';
import { parseIsoMs } from './book-matching';
import type { TargetBookRowMap } from './import-book-enrichment';

export function importBookCoversCategory(
  ctx: ImportExtendedContext,
  targetBookRowById: TargetBookRowMap
): void {
  const {
    deps,
    mode,
    dryRun,
    categorySet,
    snapshot,
    bookMap,
    stats,
    pushChange,
    neededBookCovers,
    neededBookEbooks,
    neededBookEbookAlignments,
    preinspectedBookCovers,
    expectAssetTransfers = false,
  } = ctx;

  // 15. Book Covers (manifest diff — binaries transferred by remote sync)
  if (categorySet.has('bookCovers') && snapshot.bookCovers) {
    for (const entry of snapshot.bookCovers) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.bookCovers.unmatched++;
        continue;
      }
      const target = targetBookRowById.get(matched.bookId);
      if (!target) {
        stats.bookCovers.unmatched++;
        continue;
      }

      const localInfo = target.coverPath
        ? preinspectedBookCovers?.has(target.id)
          ? (preinspectedBookCovers.get(target.id) ?? null)
          : inspectLocalBookCover(
              deps.config.coversDir,
              target.coverPath,
              target.coverHash,
              target.coverMime
            )
        : null;

      if (localInfo && localInfo.hash === entry.coverHash) {
        stats.bookCovers.skipped++;
        continue;
      }

      const srcCoverMs = parseIsoMs(entry.coverUpdatedAt ?? null);
      const dstCoverMs = parseIsoMs(target.coverUpdatedAt ?? null);
      let shouldTransfer = !localInfo || mode === 'overwrite';
      if (!shouldTransfer && localInfo) {
        if (srcCoverMs === 0 && dstCoverMs > 0) {
          shouldTransfer = false;
        } else if (srcCoverMs > 0) {
          shouldTransfer = dstCoverMs === 0 || srcCoverMs > dstCoverMs;
        } else {
          shouldTransfer = entry.coverMtimeMs > localInfo.mtimeMs;
        }
      }
      if (!shouldTransfer) {
        stats.bookCovers.skipped++;
        continue;
      }

      const isCreated = !localInfo;
      if (dryRun || expectAssetTransfers) {
        if (isCreated) stats.bookCovers.created++;
        else stats.bookCovers.updated++;
      } else {
        stats.bookCovers.skipped++;
      }

      neededBookCovers.push({
        sourceBookKey: entry.bookKey,
        targetBookId: target.id,
        expectedHash: entry.coverHash,
        expectedMtimeMs: entry.coverMtimeMs,
        expectedMime: entry.coverMime ?? null,
        expectedCoverUpdatedAt: entry.coverUpdatedAt ?? null,
      });

      if (dryRun || expectAssetTransfers) {
        pushChange({
          category: 'bookCovers',
          action: isCreated ? 'created' : 'updated',
          label: target.title,
          bookId: target.id,
          detail: isCreated ? 'Cover image' : 'Updated cover image',
        });
      }
    }
  }

  // 15b. Managed Companion EPUBs & Whisper Alignments (manifest diff)
  if (
    (categorySet.has('bookMetadata') || categorySet.has('bookCovers')) &&
    snapshot.bookEbooks &&
    neededBookEbooks
  ) {
    const localEbooksByBookSha = new Map<string, typeof bookEbooks.$inferSelect>();
    for (const e of deps.db.select().from(bookEbooks).all()) {
      localEbooksByBookSha.set(`${e.bookId}:${e.sha256}`, e);
    }
    for (const entry of snapshot.bookEbooks) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) continue;
      const target = targetBookRowById.get(matched.bookId);
      if (!target) continue;
      const existingSameSha = localEbooksByBookSha.get(`${target.id}:${entry.sha256}`);
      if (existingSameSha) continue;
      neededBookEbooks.push({
        sourceBookKey: entry.bookKey,
        ...(entry.sourceEbookId ? { sourceEbookId: entry.sourceEbookId } : {}),
        targetBookId: target.id,
        expectedSha256: entry.sha256,
        expectedFilename: entry.filename,
        expectedLabel: entry.label ?? null,
        ...(entry.isPrimary !== undefined ? { expectedIsPrimary: entry.isPrimary } : {}),
        expectedUpdatedAt: entry.updatedAt,
      });
    }
  }

  if (
    (categorySet.has('bookMetadata') || categorySet.has('bookCovers')) &&
    snapshot.bookEbookAlignments &&
    neededBookEbookAlignments
  ) {
    const localAlignments = new Map(
      deps.db
        .select()
        .from(bookEbookAlignments)
        .where(eq(bookEbookAlignments.status, 'ready'))
        .all()
        .map((a) => [`${a.bookId}:${a.ebookSha256}:${a.versionId}`, a])
    );
    for (const entry of snapshot.bookEbookAlignments) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) continue;
      const target = targetBookRowById.get(matched.bookId);
      if (!target) continue;
      const local = localAlignments.get(`${target.id}:${entry.ebookSha256}:${entry.versionId}`);
      if (local && mode === 'merge' && parseIsoMs(entry.updatedAt) <= parseIsoMs(local.updatedAt)) {
        continue;
      }
      neededBookEbookAlignments.push({
        sourceBookKey: entry.bookKey,
        targetBookId: target.id,
        expectedEbookSha256: entry.ebookSha256,
        expectedVersionId: entry.versionId,
        expectedWhisperModel: entry.whisperModel ?? null,
        expectedDurationMs: entry.durationMs ?? null,
        expectedUpdatedAt: entry.updatedAt,
      });
    }
  }
}

export function importAuthorSeriesProfilesCategory(ctx: ImportExtendedContext): void {
  const {
    deps,
    mode,
    dryRun,
    nowIso,
    categorySet,
    snapshot,
    stats,
    pushChange,
    neededAuthorImages,
    preinspectedAuthorImages,
    expectAssetTransfers = false,
  } = ctx;

  // 16. Author & Series Profiles (bios, portraits manifest diff, series descriptions)
  if (categorySet.has('authorSeriesProfiles') && snapshot.authorSeriesProfiles) {
    const localAuthors = deps.db.select().from(authors).all();
    const authorByNameLower = new Map(localAuthors.map((a) => [a.nameLower, a]));

    for (const srcAuthor of snapshot.authorSeriesProfiles.authors) {
      const target = authorByNameLower.get(srcAuthor.nameLower);
      if (!target) {
        stats.authorSeriesProfiles.unmatched++;
        continue;
      }

      let changed = false;
      const srcUpdatedMs = parseIsoMs(srcAuthor.updatedAt);
      const dstUpdatedMs = parseIsoMs(target.updatedAt);

      const srcBio = srcAuthor.bio ?? null;
      const dstBio = target.bio ?? null;
      if (
        srcBio !== dstBio &&
        ((!dstBio && Boolean(srcBio)) || mode === 'overwrite' || srcUpdatedMs > dstUpdatedMs)
      ) {
        changed = true;
        const isCreated = !dstBio && Boolean(srcBio);
        if (isCreated) stats.authorSeriesProfiles.created++;
        else stats.authorSeriesProfiles.updated++;

        pushChange({
          category: 'authorSeriesProfiles',
          action: isCreated ? 'created' : 'updated',
          label: `Author: ${target.name}`,
          detail: srcBio ? 'Bio' : 'Cleared bio',
        });

        if (!dryRun) {
          deps.db
            .update(authors)
            .set({
              bio: srcBio,
              updatedAt: mode === 'merge' ? srcAuthor.updatedAt : nowIso,
            })
            .where(eq(authors.id, target.id))
            .run();
        }
      }

      if (srcAuthor.imageHash) {
        const localImg = target.imagePath
          ? preinspectedAuthorImages?.has(target.id)
            ? (preinspectedAuthorImages.get(target.id) ?? null)
            : inspectLocalAuthorImage(deps.config.coversDir, target.imagePath, target.imageHash)
          : null;
        if (!localImg || localImg.hash !== srcAuthor.imageHash) {
          const srcMtime = srcAuthor.imageMtimeMs ?? 0;
          if (!localImg || mode === 'overwrite' || srcMtime > localImg.mtimeMs) {
            changed = true;
            const isCreated = !localImg;
            if (dryRun || expectAssetTransfers) {
              if (isCreated) stats.authorSeriesProfiles.created++;
              else stats.authorSeriesProfiles.updated++;
            }

            neededAuthorImages.push({
              sourceAuthorId: srcAuthor.sourceAuthorId,
              authorNameLower: srcAuthor.nameLower,
              targetAuthorId: target.id,
              expectedHash: srcAuthor.imageHash,
              expectedMtimeMs: srcMtime,
            });

            if (dryRun || expectAssetTransfers) {
              pushChange({
                category: 'authorSeriesProfiles',
                action: isCreated ? 'created' : 'updated',
                label: `Author: ${target.name}`,
                detail: 'Portrait image',
              });
            }
          }
        }
      }

      if (!changed) {
        stats.authorSeriesProfiles.skipped++;
      }
    }

    const localSeries = deps.db.select().from(series).all();
    const seriesByNameLower = new Map(localSeries.map((s) => [s.nameLower, s]));

    for (const srcSeries of snapshot.authorSeriesProfiles.series) {
      const target = seriesByNameLower.get(srcSeries.nameLower);
      if (!target) {
        stats.authorSeriesProfiles.unmatched++;
        continue;
      }

      const srcUpdatedMs = parseIsoMs(srcSeries.updatedAt);
      const dstUpdatedMs = parseIsoMs(target.updatedAt);
      const srcDesc = srcSeries.description ?? null;
      const dstDesc = target.description ?? null;
      if (
        srcDesc !== dstDesc &&
        ((!dstDesc && Boolean(srcDesc)) || mode === 'overwrite' || srcUpdatedMs > dstUpdatedMs)
      ) {
        const isCreated = !dstDesc && Boolean(srcDesc);
        if (isCreated) stats.authorSeriesProfiles.created++;
        else stats.authorSeriesProfiles.updated++;

        pushChange({
          category: 'authorSeriesProfiles',
          action: isCreated ? 'created' : 'updated',
          label: `Series: ${target.name}`,
          detail: srcDesc ? 'Description' : 'Cleared description',
        });

        if (!dryRun) {
          deps.db
            .update(series)
            .set({
              description: srcDesc,
              updatedAt: mode === 'merge' ? srcSeries.updatedAt : nowIso,
            })
            .where(eq(series.id, target.id))
            .run();
        }
      } else {
        stats.authorSeriesProfiles.skipped++;
      }
    }
  }
}
