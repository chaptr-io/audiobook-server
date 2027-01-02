import { alignBookEbook, type EbookAlignMode } from '../../ebook-aligner';
import type { BatchJobState } from '../../events';
import type { BatchJobHost } from './host';

export interface BatchAlignEbooksOptions {
  ebookId?: string | null;
  versionId?: string | null;
  mode?: EbookAlignMode;
  model?: 'tiny' | 'base' | null;
}

export function startBatchAlignEbooks(
  host: BatchJobHost,
  bookIds: string[],
  options: BatchAlignEbooksOptions = {}
): BatchJobState {
  const uniqueIds = Array.from(new Set(bookIds));

  return host.launchQueueableJob(
    'align_ebook',
    uniqueIds,
    options,
    async (jobId, queue, signal) =>
      host.runSequentialJob(
        jobId,
        queue,
        async (bookId, book, itemSignal, itemOpts) => {
          const title = book?.title ?? bookId;
          const res = await alignBookEbook({
            db: host.db,
            config: host.config,
            bookId,
            ebookId: itemOpts.ebookId ?? null,
            versionId: itemOpts.versionId ?? null,
            mode: itemOpts.mode ?? 'fast',
            model: itemOpts.model ?? null,
            fetchFn: host.getFetchFn(),
            signal: itemSignal,
            onProgress: (update) => {
              const jobRef = host.getJobRef(jobId);
              if (jobRef) {
                host.applyBookTelemetry(jobRef, {
                  stage: update.stage,
                  ...(update.currentFile !== undefined ? { currentFile: update.currentFile } : {}),
                  bookFraction: Math.max(0, Math.min(1, update.percent / 100)),
                });
              }
            },
          });
          const pct = Math.round(res.row.matchedRatio * 100);
          const elapsedSec = Math.max(0.1, res.stats.durationMs / 1000);
          const speedX = Math.round(res.stats.totalAudioSec / elapsedSec);
          const elapsedLabel =
            elapsedSec >= 60
              ? `${Math.floor(elapsedSec / 60)}m ${Math.round(elapsedSec % 60)}s`
              : `${elapsedSec.toFixed(1)}s`;
          const audioHours = Math.floor(res.stats.totalAudioSec / 3600);
          const audioMins = Math.round((res.stats.totalAudioSec % 3600) / 60);
          const audioLabel = audioHours > 0 ? `${audioHours}h ${audioMins}m` : `${audioMins}m`;

          return {
            status: 'succeeded',
            message: `Aligned ${res.row.cueCount.toLocaleString()}/${res.stats.totalSentences.toLocaleString()} sentences (${pct}%) for "${title}" in ${elapsedLabel}`,
            details: [
              {
                label: 'Mode',
                value:
                  res.stats.mode === 'fast' ? 'Fast Anchor (15s / 2m)' : 'Full Book (15m chunks)',
              },
              {
                label: 'Whisper Model',
                value: res.stats.whisperModel,
                mono: true,
              },
              {
                label: 'Matched Sentences',
                value: `${res.row.cueCount.toLocaleString()} / ${res.stats.totalSentences.toLocaleString()} (${pct}%)`,
                tone: pct >= 80 ? 'positive' : pct >= 50 ? 'warning' : 'danger',
              },
              {
                label: 'Samples & Segments',
                value: `${res.stats.chunksProcessed} clips → ${res.stats.transcriptSegments.toLocaleString()} segments`,
              },
              {
                label: 'Audio Duration',
                value: audioLabel,
              },
              {
                label: 'Elapsed / Speed',
                value: `${elapsedLabel} (${speedX}× realtime)`,
                tone: 'positive',
              },
            ],
          };
        },
        'book_updated',
        signal,
        { notifyPerItem: true, concurrency: 1 }
      ),
    {
      requiresNoAnyScan: true,
      requiresNoAnyOrganize: true,
      conflictingKinds: [
        'backup',
        'backup_restore',
        'organize',
        'move_library',
        'convert',
        'embed',
        'batch_delete',
        'recycle_restore',
        'recycle_delete',
        'prune_missing',
        'server_sync',
        'rescan',
      ],
    }
  );
}
