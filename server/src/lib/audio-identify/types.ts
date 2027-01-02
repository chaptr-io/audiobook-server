import type { AudioIdentifyProvider } from '../app-settings';

export interface AudioIdentifySample {
  role: 'intro' | 'outro';
  mimeType: 'audio/mpeg';
  bytes: Uint8Array;
  durationSec?: number;
}

export class AudioIdentifyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AudioIdentifyError';
  }
}

export interface GeminiModelOption {
  id: string;
  displayName: string;
}

export interface AudioIdentifyTokenUsage {
  promptTokens: number | null;
  candidatesTokens: number | null;
  thoughtsTokens: number | null;
  totalTokens: number | null;
}

export interface AudioIdentifyResult {
  provider: AudioIdentifyProvider;
  model: string;
  title: string | null;
  subtitle: string | null;
  authors: string[];
  narrators: string[];
  series: string | null;
  seriesIndex: string | null;
  publisher: string | null;
  publishedYear: number | null;
  abridged: boolean | null;
  dramatized: boolean | null;
  transcript: string;
  elapsedMs: number;
  usage?: AudioIdentifyTokenUsage;
}

export interface AudioIdentifyProgressUpdate {
  percent: number;
  stage: string;
  currentFile?: string | null;
  transferredBytes?: number | null;
  totalBytes?: number | null;
}

export interface AudioIdentifyStats {
  clipCount: number;
  clipRoles: Array<'intro' | 'outro'>;
  totalSampleBytes: number;
  introSeconds: number;
  outroSeconds: number;
  modelDownloaded?: boolean;
}

export interface ExtractAudioSamplesOptions {
  introSeconds: number;
  outroSeconds: number;
  totalDurationSec?: number | null;
  signal?: AbortSignal;
  timeoutMs?: number;
  onProgress?: (update: AudioIdentifyProgressUpdate) => void;
}

export const API_REQUEST_TIMEOUT_MS = 60_000;
export const MAX_API_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_AUDIO_TRANSCRIPT_CHARS = 32_000;
