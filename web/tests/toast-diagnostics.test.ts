import { describe, expect, it } from 'bun:test';
import {
  computeByteEtaSec,
  computeItemEtaSec,
  formatDurationMs,
} from '../src/components/batch/toasts/ToastDiagnosticsPrimitives';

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
});
