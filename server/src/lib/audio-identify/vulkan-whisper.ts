import { createWriteStream, existsSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { FetchLike } from '../audible';
import {
  buildCombinedSignal,
  fetchOpenAICompatibleSafe,
  formatSampleSizeKb,
  readBoundedText,
} from './http';
import {
  API_REQUEST_TIMEOUT_MS,
  AudioIdentifyError,
  type AudioIdentifyProgressUpdate,
} from './types';

const VULKAN_DOWNLOAD_TIMEOUT_MS = 600_000;
const VULKAN_GGML_MODELS = new Set([
  'tiny',
  'tiny.en',
  'base',
  'base.en',
  'small',
  'small.en',
  'medium',
  'large-v3',
  'large-v3-turbo',
]);
export const VULKAN_MODELS_DIR = '/whisper-models';
const VULKAN_SERVER_MODELS_DIR = '/models';
const inFlightVulkanDownloads = new Map<string, Promise<void>>();
const loadedVulkanModelByOrigin = new Map<string, string>();

export function resetVulkanWhisperCacheForTests(): void {
  loadedVulkanModelByOrigin.clear();
  inFlightVulkanDownloads.clear();
}

export function isVulkanWhisperBaseUrl(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname.toLowerCase() === 'whisper-vulkan';
  } catch {
    return false;
  }
}

async function downloadVulkanGgmlModel(params: {
  model: string;
  modelsDir: string;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
  onProgress?: (update: AudioIdentifyProgressUpdate) => void;
}): Promise<boolean> {
  if (params.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const targetPath = join(params.modelsDir, `ggml-${params.model}.bin`);
  if (existsSync(targetPath)) {
    try {
      if (statSync(targetPath).size > 0) {
        return false;
      }
    } catch {
      // Proceed to re-download
    }
  }

  const key = `${params.modelsDir}::${params.model}`;
  let downloadPromise = inFlightVulkanDownloads.get(key);
  let startedHere = false;
  if (!downloadPromise) {
    startedHere = true;
    const downloadUrl = `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${encodeURIComponent(params.model)}.bin`;
    const tmpPath = `${targetPath}.tmp.${process.pid}.${Date.now()}`;
    const fetchFn = params.fetchFn ?? fetch;

    downloadPromise = (async () => {
      const { signal, cleanup } = buildCombinedSignal(undefined, VULKAN_DOWNLOAD_TIMEOUT_MS);
      const out = createWriteStream(tmpPath, { mode: 0o644 });
      try {
        const res = await fetchFn(downloadUrl, { method: 'GET', signal });
        if (!res.ok) {
          const errText = await readBoundedText(res, 64 * 1024).catch(() => '');
          throw new AudioIdentifyError(
            `Failed to download Vulkan Whisper model '${params.model}' (HTTP ${res.status})${errText ? `: ${errText.slice(0, 200)}` : ''}`
          );
        }
        const totalHeader = res.headers.get('content-length');
        const totalBytes = totalHeader ? Number.parseInt(totalHeader, 10) : NaN;
        const validTotal = Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : null;

        if (!res.body) {
          const buf = new Uint8Array(await res.arrayBuffer());
          await new Promise<void>((resolve, reject) => {
            out.end(buf, (err?: Error | null) => (err ? reject(err) : resolve()));
          });
        } else {
          const reader = res.body.getReader();
          let downloaded = 0;
          let lastEmitMs = 0;
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              if (!value) continue;
              downloaded += value.byteLength;
              if (!out.write(value)) {
                await new Promise<void>((resolve) => out.once('drain', resolve));
              }
              const now = Date.now();
              if (now - lastEmitMs >= 250) {
                lastEmitMs = now;
                const frac = validTotal ? Math.min(0.99, downloaded / validTotal) : 0.5;
                params.onProgress?.({
                  percent: Math.round(50 + frac * 15),
                  stage: `Downloading Vulkan Whisper model '${params.model}' (${formatSampleSizeKb(downloaded)}${validTotal ? ` / ${formatSampleSizeKb(validTotal)}` : ''})…`,
                  transferredBytes: downloaded,
                  totalBytes: validTotal,
                });
              }
            }
          } finally {
            reader.releaseLock();
          }
          await new Promise<void>((resolve, reject) => {
            out.end((err?: Error | null) => (err ? reject(err) : resolve()));
          });
        }

        renameSync(tmpPath, targetPath);
      } catch (err) {
        out.destroy();
        try {
          rmSync(tmpPath, { force: true });
        } catch {
          // ignore cleanup failure
        }
        throw err;
      } finally {
        cleanup();
      }
    })();

    inFlightVulkanDownloads.set(key, downloadPromise);
    void downloadPromise
      .finally(() => {
        if (inFlightVulkanDownloads.get(key) === downloadPromise) {
          inFlightVulkanDownloads.delete(key);
        }
      })
      .catch(() => {});
  }

  if (!params.signal) {
    await downloadPromise;
    return startedHere;
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    params.signal!.addEventListener('abort', onAbort, { once: true });
    downloadPromise!.then(
      () => {
        params.signal!.removeEventListener('abort', onAbort);
        resolve();
      },
      (err) => {
        params.signal!.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
  return startedHere;
}

export async function ensureVulkanWhisperModelLoaded(params: {
  baseUrl: string;
  model: string;
  headers: Record<string, string>;
  modelsDir: string;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
  onProgress?: (update: AudioIdentifyProgressUpdate) => void;
  onModelDownloaded?: () => void;
}): Promise<void> {
  if (!VULKAN_GGML_MODELS.has(params.model)) {
    throw new AudioIdentifyError(
      `Unsupported Vulkan Whisper model '${params.model}'. Supported models: ${Array.from(VULKAN_GGML_MODELS).join(', ')}.`
    );
  }

  const origin = new URL(params.baseUrl).origin;
  if (existsSync(params.modelsDir)) {
    const downloaded = await downloadVulkanGgmlModel({
      model: params.model,
      modelsDir: params.modelsDir,
      fetchFn: params.fetchFn,
      signal: params.signal,
      onProgress: params.onProgress,
    });
    if (downloaded) {
      params.onModelDownloaded?.();
    }
  }

  if (loadedVulkanModelByOrigin.get(origin) === params.model) {
    return;
  }

  params.onProgress?.({
    percent: 66,
    stage: `Loading Vulkan Whisper model '${params.model}' onto GPU…`,
  });

  const form = new FormData();
  form.append('model', `${VULKAN_SERVER_MODELS_DIR}/ggml-${params.model}.bin`);
  const { signal, cleanup } = buildCombinedSignal(params.signal, API_REQUEST_TIMEOUT_MS);
  try {
    const res = await fetchOpenAICompatibleSafe(
      `${origin}/load`,
      {
        method: 'POST',
        headers: params.headers,
        body: form,
        signal,
      },
      params.fetchFn
    );
    if (!res.ok) {
      loadedVulkanModelByOrigin.delete(origin);
      const errText = await readBoundedText(res, 64 * 1024).catch(() => '');
      throw new AudioIdentifyError(
        `Failed to load Vulkan Whisper model '${params.model}' (HTTP ${res.status})${errText ? `: ${errText.slice(0, 200)}` : ''}`
      );
    }
    loadedVulkanModelByOrigin.set(origin, params.model);
  } finally {
    cleanup();
  }
}
