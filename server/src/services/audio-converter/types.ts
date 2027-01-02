import type { BatchConvertTelemetry } from '../events';

export type ConvertTargetFormat = 'm4b' | 'opus';
export type M4bBitratePreset = 'auto' | '64k' | '96k' | '128k';
export type OpusBitratePreset = '32k' | '48k' | '64k';
export type ConvertBitratePreset = M4bBitratePreset | OpusBitratePreset;

export interface ConvertBookProgress {
  stage: 'preparing' | 'converting' | 'copying' | 'finalizing';
  fraction: number; // 0..1
  currentFile?: string | null;
  transferredBytes?: number;
  totalBytes?: number;
  transferBytesPerSec?: number | null;
  telemetry?: BatchConvertTelemetry;
}

export type ConvertOriginalHandling = 'keep' | 'recycle';

export interface ConvertBookOptions {
  format: ConvertTargetFormat;
  bitrate: ConvertBitratePreset;
  mono?: boolean;
  sourceVersionId?: string;
  originalHandling?: ConvertOriginalHandling;
  makePrimary?: boolean;
  coversDir?: string;
  opusEncodeWorkers?: number;
  actor?: import('../book-history').BookHistoryActor;
  signal?: AbortSignal;
  onProgress?: (progress: ConvertBookProgress) => void;
}

export interface ConvertBookResult {
  bookId: string;
  title: string;
  versionId: string;
  sourceVersionId: string;
  originalHandling: ConvertOriginalHandling;
  format: ConvertTargetFormat;
  bitrate: ConvertBitratePreset;
  mono: boolean;
  isStreamCopy: boolean;
  originalBytes: number;
  convertedBytes: number;
  savedBytes: number;
  originalTrackCount: number;
  chapterCount: number;
  totalDurationSec: number;
  outputRelativePath: string;
  recycleBinPath: string | null;
}

export interface ConvertSourceInfo {
  fileCount: number;
  totalBytes: number;
  totalDurationSec: number;
  extensions: string[];
  codecs: string[];
  effectiveBitrateKbps: number | null;
  minBitrateKbps: number | null;
  maxBitrateKbps: number | null;
  channels: number | null;
  channelLayout: string | null;
  sampleRate: number | null;
}

export interface ConvertPreviewResult {
  audioBuffer: Buffer;
  mimeType: string;
  format: ConvertTargetFormat;
  bitrate: ConvertBitratePreset;
  mono: boolean;
  startOffsetSec: number;
  trackId: string;
  trackOffsetSec: number;
  previewDurationSec: number;
  previewBytes: number;
  originalTotalBytes: number;
  estimatedTotalBytes: number;
  estimatedSavingsBytes: number;
}

export interface ChapterInput {
  title: string;
  startSec: number;
  endSec: number;
}

export interface FfmpegProgressSample {
  fraction: number;
  outTimeSec: number;
  speedX: number | null;
  totalSizeBytes: number | null;
  isEnd: boolean;
}

export interface OpusEncodeChunk {
  index: number;
  inputPath: string;
  startSec?: number;
  durationSec?: number;
  estimatedDurationSec: number;
}

export interface ParallelOpusProgressUpdate {
  fraction: number;
  phase: 'encoding' | 'muxing';
  encodedDurationSec: number;
  encodingSpeedX: number | null;
  outputBytes: number | null;
  parallelWorkers: number;
  totalChunks: number;
  completedChunks: number;
  activeWorkers: number;
}
