import { eq } from 'drizzle-orm';
import { authors } from '../../../db/schema';
import { type AudibleRegion, fetchRemoteImage, searchAudnexusAuthors } from '../../../lib/audible';
import { invalidateCoverThumbnail } from '../../../lib/cover-thumbs';
import { createAbortError, isAbortError } from '../../../lib/ffprobe';
import { saveAuthorPortraitBytes } from '../../author-portrait';
import type { BatchJobState } from '../../events';
import { pickBestAudnexusAuthorMatch } from '../author-match';
import { buildItemDetails } from '../result-details';
import { type BatchMatchAuthorsOptions, sleepAbortable } from '../types';
import type { BatchJobHost } from './host';

export function startBatchMatchAuthors(
  host: BatchJobHost,
  authorIds: string[],
  options: BatchMatchAuthorsOptions = {}
): BatchJobState {
  const resolvedOptions = {
    region: (options.region ?? 'us') as AudibleRegion,
    overwriteImage: options.overwriteImage ?? false,
    overwriteBio: options.overwriteBio ?? false,
  };

  return host.launchQueueableJob(
    'match_authors',
    authorIds,
    resolvedOptions,
    (jobId, queue, signal) =>
      host.runSequentialAuthorJob(
        jobId,
        queue,
        async (authorId, author, jobSignal, itemOptions) => {
          const { region, overwriteImage, overwriteBio } = itemOptions;
          if (jobSignal.aborted) {
            throw createAbortError('Author match cancelled');
          }

          if (!author) {
            return { status: 'failed', message: 'Author not found' };
          }

          const needImage = overwriteImage || !author.imagePath;
          const needBio = overwriteBio || !author.bio?.trim();

          if (!needImage && !needBio) {
            return { status: 'skipped', message: 'Already has photo and bio' };
          }

          const currentForAudnexus = host.getJobRef(jobId);
          if (currentForAudnexus && currentForAudnexus.currentBookId === authorId) {
            host.applyBookTelemetry(currentForAudnexus, {
              stage: 'Searching Audnexus authors',
              bookFraction: 0.3,
            });
          }

          const fetchFn = host.getFetchFn();
          const candidates = await searchAudnexusAuthors(
            { name: author.name, region },
            fetchFn,
            jobSignal
          );
          if (jobSignal.aborted) {
            throw createAbortError('Author match cancelled');
          }
          const match = pickBestAudnexusAuthorMatch(author.name, candidates, needImage, needBio);

          if (!match) {
            return { status: 'skipped', message: 'No confident Audnexus match found' };
          }

          let nextImagePath = author.imagePath;
          let nextImageHash = author.imageHash;
          let imageUpdated = false;
          let imageError: string | null = null;

          if (needImage && match.imageUrl) {
            const currentForPortrait = host.getJobRef(jobId);
            if (currentForPortrait && currentForPortrait.currentBookId === authorId) {
              host.applyBookTelemetry(currentForPortrait, {
                stage: 'Downloading author portrait',
                bookFraction: 0.65,
              });
            }
            try {
              const remote = await fetchRemoteImage(match.imageUrl, fetchFn, jobSignal);
              if (jobSignal.aborted) {
                throw createAbortError('Author match cancelled');
              }
              const saved = await saveAuthorPortraitBytes(
                host.config.coversDir,
                authorId,
                remote.bytes,
                remote.ext,
                jobSignal
              );
              invalidateCoverThumbnail(host.config.coversDir, `author-${authorId}`);
              nextImagePath = saved.relImagePath;
              nextImageHash = saved.imageHash;
              imageUpdated = true;
            } catch (err) {
              if (isAbortError(err) || jobSignal.aborted) {
                throw createAbortError('Author match cancelled');
              }
              imageError = err instanceof Error ? err.message : 'Failed to download portrait';
            }
          }

          if (jobSignal.aborted) {
            throw createAbortError('Author match cancelled');
          }

          let nextBio = author.bio;
          let bioUpdated = false;
          if (needBio && match.description) {
            nextBio = match.description;
            bioUpdated = true;
          }

          if (!imageUpdated && !bioUpdated) {
            if (imageError) {
              return { status: 'failed', message: imageError };
            }
            return { status: 'skipped', message: 'Match had no new photo or bio' };
          }

          const nowIso = new Date().toISOString();
          host.db
            .update(authors)
            .set({
              bio: nextBio,
              imagePath: nextImagePath,
              imageHash: nextImageHash,
              updatedAt: nowIso,
            })
            .where(eq(authors.id, authorId))
            .run();

          if (host.config.NODE_ENV !== 'test') {
            await sleepAbortable(150, jobSignal);
          }

          const parts: string[] = [];
          if (imageUpdated) parts.push('photo');
          if (bioUpdated) parts.push('bio');
          return {
            status: 'succeeded',
            message: `Updated ${parts.join(' & ')} (${match.asin})`,
            details: buildItemDetails([
              { label: 'ASIN', value: match.asin, mono: true },
              { label: 'Region', value: region.toUpperCase() },
              {
                label: 'Photo',
                value: imageUpdated ? 'Updated' : imageError ? 'Failed' : 'Unchanged',
                tone: imageUpdated ? 'positive' : imageError ? 'warning' : 'default',
              },
              {
                label: 'Bio',
                value: bioUpdated ? 'Updated' : 'Unchanged',
                tone: bioUpdated ? 'positive' : 'default',
              },
              imageError && {
                label: 'Warning',
                value: imageError,
                tone: 'warning',
                fullWidth: true,
              },
            ]),
          };
        },
        signal
      ),
    {
      conflictingKinds: ['merge_authors', 'merge_narrators', 'backup', 'backup_restore'],
    }
  );
}
