import { describe, expect, it } from 'bun:test';
import { getDismissibleToastSummary } from '../src/lib/toast-stack';
import { buildUploadToastSummary, type InboxUploadFileEntry } from '../src/lib/upload-toast';

describe('upload-toast', () => {
  it('returns null when there are no upload items', () => {
    expect(buildUploadToastSummary([], 1000)).toBeNull();
  });

  it('computes progress, bytes, and speed for active uploads', () => {
    const items: InboxUploadFileEntry[] = [
      {
        id: '1',
        filename: 'part1.mp3',
        relativePath: 'My Book/part1.mp3',
        totalBytes: 1000,
        bytesUploaded: 1000,
        bytesPerSec: null,
        status: 'uploaded',
      },
      {
        id: '2',
        filename: 'part2.mp3',
        relativePath: 'My Book/part2.mp3',
        totalBytes: 1000,
        bytesUploaded: 500,
        bytesPerSec: 250_000,
        status: 'uploading',
      },
    ];

    const summary = buildUploadToastSummary(items, 1000);
    expect(summary).not.toBeNull();
    expect(summary!.percent).toBe(75);
    expect(summary!.bytesUploaded).toBe(1500);
    expect(summary!.totalBytes).toBe(2000);
    expect(summary!.bytesPerSec).toBe(250_000);
    expect(summary!.isRunning).toBe(true);
    expect(summary!.completedCount).toBe(1);
    expect(summary!.currentItem?.filename).toBe('part2.mp3');
  });

  it('integrates with getDismissibleToastSummary', () => {
    const running = getDismissibleToastSummary({
      jobs: [],
      scans: [],
      embeds: [],
      canDismissScan: true,
      canDismissEmbed: true,
      hasUploadToast: true,
      isUploadRunning: true,
      canDismissUpload: true,
    });
    expect(running.hasRunning).toBe(true);
    expect(running.canDismissUploadToast).toBe(false);
    expect(running.dismissibleCount).toBe(0);

    const finished = getDismissibleToastSummary({
      jobs: [],
      scans: [],
      embeds: [],
      canDismissScan: true,
      canDismissEmbed: true,
      hasUploadToast: true,
      isUploadRunning: false,
      canDismissUpload: true,
    });
    expect(finished.hasRunning).toBe(false);
    expect(finished.canDismissUploadToast).toBe(true);
    expect(finished.dismissibleCount).toBe(1);
  });
});
