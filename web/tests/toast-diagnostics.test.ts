import { describe, expect, it } from 'bun:test';
import {
  formatConvertCollapsedTelemetry,
  formatConvertProfile,
  formatConvertSizeDelta,
  formatConvertSpeed,
} from '../src/components/batch/toasts/ConvertDiagnosticsPanel';
import {
  computeByteEtaSec,
  computeConvertEtaSec,
  computeItemEtaSec,
  formatDurationMs,
  formatToastStartedAt,
  getToastCardClassName,
} from '../src/components/batch/toasts/ToastDiagnosticsPrimitives';
import type { BatchConvertTelemetry, BatchJob } from '../src/types/api';

describe('ToastDiagnosticsPrimitives helpers', () => {
  it('formats durations across milliseconds, seconds, and minutes', () => {
    expect(formatDurationMs(-5)).toBe('0ms');
    expect(formatDurationMs(Number.NaN)).toBe('0ms');
    expect(formatDurationMs(420)).toBe('420ms');
    expect(formatDurationMs(2450)).toBe('2.5s');
    expect(formatDurationMs(14200)).toBe('14s');
    expect(formatDurationMs(95_000)).toBe('1:35');
  });

  it('computes byte-based ETA cleanly and handles invalid or finished inputs', () => {
    expect(computeByteEtaSec(null, 1000, 100)).toBeNull();
    expect(computeByteEtaSec(500, 1000, 0)).toBeNull();
    expect(computeByteEtaSec(1000, 1000, 100)).toBeNull();
    expect(computeByteEtaSec(1200, 1000, 100)).toBeNull();
    expect(computeByteEtaSec(250, 1000, 250)).toBe(3);
    expect(computeByteEtaSec(990, 1000, 1000)).toBe(1);
  });

  it('computes item-based ETA cleanly and enforces minCompleted and elapsed threshold', () => {
    expect(computeItemEtaSec(0, 100, 5000)).toBeNull();
    expect(computeItemEtaSec(1, 100, 5000, 2)).toBeNull();
    expect(computeItemEtaSec(5, 100, 500)).toBeNull();
    expect(computeItemEtaSec(10, 10, 10_000)).toBeNull();
    expect(computeItemEtaSec(10, 110, 10_000)).toBe(100);
    expect(computeItemEtaSec(2, 22, 4000, 2)).toBe(40);
  });

  it('formats toast start timestamps for ISO strings and ms values, handling same-year vs cross-year', () => {
    expect(formatToastStartedAt(null)).toBeNull();
    expect(formatToastStartedAt(undefined)).toBeNull();
    expect(formatToastStartedAt('')).toBeNull();
    expect(formatToastStartedAt('not-a-date')).toBeNull();
    expect(formatToastStartedAt(0)).toBeNull();
    expect(formatToastStartedAt(-1000)).toBeNull();
    expect(formatToastStartedAt(Number.NaN)).toBeNull();

    const nowMs = new Date(2026, 11, 7, 21, 30, 0).getTime();
    const sameYearDate = new Date(2026, 11, 7, 14, 15, 0);
    const sameYearFormatted = formatToastStartedAt(sameYearDate.toISOString(), nowMs);
    expect(sameYearFormatted).not.toBeNull();
    expect(sameYearFormatted!.label).not.toContain('2026');
    expect(sameYearFormatted!.full).toBe(`Started ${sameYearDate.toLocaleString()}`);

    const prevYearDate = new Date(2025, 4, 10, 9, 5, 0);
    const prevYearFormatted = formatToastStartedAt(prevYearDate.getTime(), nowMs);
    expect(prevYearFormatted).not.toBeNull();
    expect(prevYearFormatted!.label).toContain('2025');
    expect(prevYearFormatted!.full).toBe(`Started ${prevYearDate.toLocaleString()}`);
  });

  it('omits nested backdrop-blur and popover shadow in tray mode', () => {
    const floatingClass = getToastCardClassName('floating');
    const trayClass = getToastCardClassName('tray');

    expect(floatingClass).toContain('backdrop-blur-xl');
    expect(floatingClass).toContain('theme-popover-shadow');
    expect(trayClass).not.toContain('backdrop-blur-xl');
    expect(trayClass).not.toContain('theme-popover-shadow');
  });

  it('computes convert encoding ETA from remaining audio duration and speed multiplier', () => {
    const base: BatchConvertTelemetry = {
      format: 'opus',
      bitrate: '48k',
      mono: true,
      isStreamCopy: false,
      originalHandling: 'keep',
      sourceTrackCount: 12,
      chapterCount: 40,
      sourceBytes: 500 * 1024 * 1024,
      totalDurationSec: 36000,
      encodedDurationSec: 18000,
      encodingSpeedX: 40,
      outputBytes: 120 * 1024 * 1024,
      phase: 'encoding',
    };

    expect(computeConvertEtaSec(base)).toBe(450);
    expect(computeConvertEtaSec({ ...base, encodingSpeedX: null })).toBeNull();
    expect(computeConvertEtaSec({ ...base, encodingSpeedX: 0 })).toBeNull();
    expect(computeConvertEtaSec({ ...base, encodedDurationSec: 36000 })).toBeNull();
    expect(computeConvertEtaSec({ ...base, phase: 'muxing' })).toBeNull();
    expect(computeConvertEtaSec(null)).toBeNull();
  });

  it('formats convert collapsed telemetry, profiles, speed, and size deltas', () => {
    const telemetry: BatchConvertTelemetry = {
      format: 'opus',
      bitrate: '48k',
      mono: true,
      isStreamCopy: false,
      originalHandling: 'keep',
      sourceTrackCount: 12,
      chapterCount: 40,
      sourceBytes: 500 * 1024 * 1024,
      totalDurationSec: 58140,
      encodedDurationSec: 23292,
      encodingSpeedX: 42.5,
      outputBytes: 140 * 1024 * 1024,
      phase: 'encoding',
      parallelWorkers: 8,
      totalChunks: 8,
      completedChunks: 3,
      activeWorkers: 8,
    };

    expect(formatConvertProfile(telemetry)).toBe('Opus 48k mono');
    expect(formatConvertProfile({ ...telemetry, isStreamCopy: true })).toBe('Stream copy');
    expect(formatConvertProfile({ ...telemetry, format: 'm4b', bitrate: '64k', mono: false })).toBe(
      'AAC 64k'
    );
    expect(formatConvertSpeed(42.5)).toBe('42.5x');
    expect(formatConvertSpeed(124.7)).toBe('125x');
    expect(formatConvertSizeDelta(500 * 1024 * 1024, 300 * 1024 * 1024)).toBe(
      'from 500.0 MB (-40%)'
    );
    expect(formatConvertSizeDelta(500 * 1024 * 1024, 550 * 1024 * 1024)).toBe(
      'from 500.0 MB (+10%)'
    );

    const job: BatchJob = {
      jobId: 'job-convert-1',
      kind: 'convert',
      status: 'running',
      totalBooks: 1,
      completedBooks: 0,
      succeededCount: 0,
      skippedCount: 0,
      failedCount: 0,
      currentBookId: 'book-1',
      currentBookTitle: 'Beginnings',
      percent: 40,
      stage: 'Encoding Opus chunks (3/8)',
      currentFile: null,
      convertTelemetry: telemetry,
      startedAt: '2026-12-12T13:35:00.000Z',
      finishedAt: null,
      results: [],
      error: null,
    };

    expect(formatConvertCollapsedTelemetry(job, 19)).toBe(
      'Opus 48k mono · 6:28:12 / 16:09:00 · 42.5x · ETA ~0:19'
    );
    expect(
      formatConvertCollapsedTelemetry(
        {
          ...job,
          convertTelemetry: { ...telemetry, phase: 'muxing' },
        },
        null
      )
    ).toBe('Muxing 8 chunks · Opus 48k mono');
  });
});
