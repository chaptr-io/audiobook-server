import { hostname } from 'node:os';
import type { AppConfig } from '../config';
import type { FetchLike } from './audible';
import { readStreamWithLimit } from './read-body';

export type WhisperContainerId = 'cpu' | 'nvidia' | 'vulkan';
export type WhisperContainerAction = 'start' | 'stop';
export type WhisperContainerState = 'running' | 'starting' | 'stopped' | 'not_created' | 'error';

export interface WhisperContainerSpec {
  id: WhisperContainerId;
  serviceName: string;
  label: string;
  baseUrl: string;
  profile: string;
  devFlag: string;
}

export const WHISPER_CONTAINER_SPECS: readonly WhisperContainerSpec[] = [
  {
    id: 'cpu',
    serviceName: 'whisper',
    label: 'CPU (Speaches)',
    baseUrl: 'http://whisper:8000/v1',
    profile: 'whisper',
    devFlag: '--whisper',
  },
  {
    id: 'nvidia',
    serviceName: 'whisper-nvidia',
    label: 'NVIDIA GPU (CUDA)',
    baseUrl: 'http://whisper-nvidia:8000/v1',
    profile: 'whisper-nvidia',
    devFlag: '--whisper-nvidia',
  },
  {
    id: 'vulkan',
    serviceName: 'whisper-vulkan',
    label: 'AMD / Intel GPU (Vulkan)',
    baseUrl: 'http://whisper-vulkan:8000/v1',
    profile: 'whisper-vulkan',
    devFlag: '--whisper-vulkan',
  },
];

const SPEC_BY_ID = new Map<WhisperContainerId, WhisperContainerSpec>(
  WHISPER_CONTAINER_SPECS.map((s) => [s.id, s])
);

export interface WhisperContainerStatus {
  id: WhisperContainerId;
  serviceName: string;
  label: string;
  baseUrl: string;
  profile: string;
  devFlag: string;
  state: WhisperContainerState;
  dockerState: string | null;
  statusText: string | null;
  containerName: string | null;
  canStart: boolean;
  canStop: boolean;
}

export interface WhisperContainersResponse {
  available: boolean;
  reason: string | null;
  composeProject: string | null;
  containers: WhisperContainerStatus[];
}

export class WhisperDockerError extends Error {
  readonly statusCode: 400 | 404 | 502 | 503;

  constructor(message: string, statusCode: 400 | 404 | 502 | 503 = 502) {
    super(message);
    this.name = 'WhisperDockerError';
    this.statusCode = statusCode;
  }
}

interface DockerContainerListItem {
  Id?: string;
  Names?: string[];
  State?: string;
  Status?: string;
  Labels?: Record<string, string>;
}

interface DockerContainerInspect {
  Config?: {
    Labels?: Record<string, string>;
  };
}

const MAX_DOCKER_RESPONSE_BYTES = 2 * 1024 * 1024;
const LIST_TIMEOUT_MS = 5_000;
const START_TIMEOUT_MS = 20_000;
const STOP_TIMEOUT_MS = 25_000;

const cachedComposeProjectByKey = new Map<string, string | null>();

export function resetWhisperDockerCacheForTests(): void {
  cachedComposeProjectByKey.clear();
}

function buildNotCreatedContainers(): WhisperContainerStatus[] {
  return WHISPER_CONTAINER_SPECS.map((spec) => ({
    ...spec,
    state: 'not_created',
    dockerState: null,
    statusText: null,
    containerName: null,
    canStart: false,
    canStop: false,
  }));
}

function mapDockerState(rawState: string | undefined): {
  state: WhisperContainerState;
  canStart: boolean;
  canStop: boolean;
} {
  const lower = (rawState ?? '').trim().toLowerCase();
  switch (lower) {
    case 'running':
      return { state: 'running', canStart: false, canStop: true };
    case 'restarting':
      return { state: 'starting', canStart: false, canStop: true };
    case 'created':
    case 'exited':
    case 'paused':
      return { state: 'stopped', canStart: true, canStop: false };
    case 'dead':
    case 'removing':
      return { state: 'error', canStart: false, canStop: false };
    default:
      return { state: 'error', canStart: false, canStop: false };
  }
}

async function readBoundedResponseText(res: Response): Promise<string> {
  if (res.body) {
    const bytes = await readStreamWithLimit(res.body, MAX_DOCKER_RESPONSE_BYTES);
    return new TextDecoder().decode(bytes);
  }
  const text = await res.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_DOCKER_RESPONSE_BYTES) {
    throw new WhisperDockerError('Docker proxy response exceeded maximum size', 502);
  }
  return text;
}

function extractDockerErrorMessage(rawBody: string, fallback: string): string {
  const trimmed = rawBody.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = JSON.parse(trimmed) as { message?: unknown };
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return parsed.message.trim();
    }
  } catch {
    // Plain text error body
  }
  return trimmed.slice(0, 240);
}

function combineSignals(
  timeoutMs: number,
  externalSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Docker proxy request timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  timer.unref?.();

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new Error('Request cancelled'));
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

async function resolveOwnComposeProject(params: {
  proxyUrl: string;
  configuredProject?: string;
  selfHostname: string;
  fetchFn: FetchLike;
  signal?: AbortSignal;
}): Promise<string | null> {
  if (params.configuredProject) {
    return params.configuredProject;
  }
  const cacheKey = `${params.proxyUrl}::${params.selfHostname}`;
  if (cachedComposeProjectByKey.has(cacheKey)) {
    return cachedComposeProjectByKey.get(cacheKey) ?? null;
  }

  const { signal, cleanup } = combineSignals(LIST_TIMEOUT_MS, params.signal);
  try {
    const res = await params.fetchFn(
      `${params.proxyUrl}/containers/${encodeURIComponent(params.selfHostname)}/json`,
      { method: 'GET', signal }
    );
    if (!res.ok) {
      // Cache null only on 404 (not running inside a compose container on this daemon).
      if (res.status === 404) {
        cachedComposeProjectByKey.set(cacheKey, null);
      }
      return null;
    }
    const text = await readBoundedResponseText(res);
    const parsed = JSON.parse(text) as DockerContainerInspect;
    const project = parsed.Config?.Labels?.['com.docker.compose.project']?.trim() || null;
    cachedComposeProjectByKey.set(cacheKey, project);
    return project;
  } catch {
    return null;
  } finally {
    cleanup();
  }
}

async function fetchScopedDockerContainers(params: {
  proxyUrl: string;
  configuredProject?: string;
  selfHostname: string;
  fetchFn: FetchLike;
  signal?: AbortSignal;
}): Promise<{
  composeProject: string | null;
  byService: Map<string, DockerContainerListItem>;
}> {
  const composeProject = await resolveOwnComposeProject(params);
  const { signal, cleanup } = combineSignals(LIST_TIMEOUT_MS, params.signal);
  try {
    const res = await params.fetchFn(`${params.proxyUrl}/containers/json?all=1`, {
      method: 'GET',
      signal,
    });
    if (!res.ok) {
      const body = await readBoundedResponseText(res).catch(() => '');
      const detail = extractDockerErrorMessage(body, `HTTP ${res.status}`);
      throw new WhisperDockerError(`Docker proxy rejected container listing: ${detail}`, 502);
    }
    const text = await readBoundedResponseText(res);
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) {
      throw new WhisperDockerError('Unexpected response from Docker proxy', 502);
    }

    const allowedServices = new Set(WHISPER_CONTAINER_SPECS.map((s) => s.serviceName));
    const byService = new Map<string, DockerContainerListItem>();

    for (const raw of parsed as DockerContainerListItem[]) {
      const labels = raw.Labels ?? {};
      const service = labels['com.docker.compose.service']?.trim();
      if (!service || !allowedServices.has(service)) continue;

      const containerProject = labels['com.docker.compose.project']?.trim() || null;
      if (composeProject && containerProject !== composeProject) {
        continue;
      }

      // Prefer a running container if multiple exist when composeProject is unknown.
      const existing = byService.get(service);
      if (
        !existing ||
        (existing.State?.toLowerCase() !== 'running' && raw.State?.toLowerCase() === 'running')
      ) {
        byService.set(service, raw);
      }
    }

    return { composeProject, byService };
  } finally {
    cleanup();
  }
}

function buildStatusList(
  byService: Map<string, DockerContainerListItem>
): WhisperContainerStatus[] {
  return WHISPER_CONTAINER_SPECS.map((spec) => {
    const item = byService.get(spec.serviceName);
    if (!item || !item.Id) {
      return {
        ...spec,
        state: 'not_created',
        dockerState: null,
        statusText: null,
        containerName: null,
        canStart: false,
        canStop: false,
      };
    }

    const mapped = mapDockerState(item.State);
    const rawName = Array.isArray(item.Names) && item.Names[0] ? item.Names[0] : null;
    const containerName = rawName ? rawName.replace(/^\/+/, '') : null;

    return {
      ...spec,
      state: mapped.state,
      dockerState: item.State?.trim() || null,
      statusText: item.Status?.trim() || null,
      containerName,
      canStart: mapped.canStart,
      canStop: mapped.canStop,
    };
  });
}

export async function listWhisperContainers(
  config: Pick<AppConfig, 'DOCKER_PROXY_URL' | 'DOCKER_COMPOSE_PROJECT'>,
  options?: {
    fetchFn?: FetchLike;
    signal?: AbortSignal;
    selfHostname?: string;
  }
): Promise<WhisperContainersResponse> {
  const proxyUrl = config.DOCKER_PROXY_URL?.trim();
  if (!proxyUrl) {
    return {
      available: false,
      reason:
        'Docker container controls are disabled (DOCKER_PROXY_URL is not configured). Start or stop Whisper containers via Docker Compose.',
      composeProject: config.DOCKER_COMPOSE_PROJECT ?? null,
      containers: buildNotCreatedContainers(),
    };
  }

  const fetchFn = options?.fetchFn ?? fetch;
  const selfHostname = options?.selfHostname ?? hostname();

  try {
    const { composeProject, byService } = await fetchScopedDockerContainers({
      proxyUrl,
      configuredProject: config.DOCKER_COMPOSE_PROJECT,
      selfHostname,
      fetchFn,
      signal: options?.signal,
    });
    return {
      available: true,
      reason: null,
      composeProject,
      containers: buildStatusList(byService),
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Unable to reach Docker proxy';
    return {
      available: false,
      reason: `Docker proxy is unreachable (${detail}). Ensure the docker-proxy service is running.`,
      composeProject: config.DOCKER_COMPOSE_PROJECT ?? null,
      containers: buildNotCreatedContainers(),
    };
  }
}

export async function controlWhisperContainer(
  config: Pick<AppConfig, 'DOCKER_PROXY_URL' | 'DOCKER_COMPOSE_PROJECT'>,
  id: WhisperContainerId,
  action: WhisperContainerAction,
  options?: {
    fetchFn?: FetchLike;
    signal?: AbortSignal;
    selfHostname?: string;
  }
): Promise<{
  changed: boolean;
  container: WhisperContainerStatus;
  list: WhisperContainersResponse;
}> {
  const spec = SPEC_BY_ID.get(id);
  if (!spec) {
    throw new WhisperDockerError(`Unknown Whisper container '${String(id)}'`, 400);
  }
  if (action !== 'start' && action !== 'stop') {
    throw new WhisperDockerError(`Unsupported action '${String(action)}'`, 400);
  }

  const proxyUrl = config.DOCKER_PROXY_URL?.trim();
  if (!proxyUrl) {
    throw new WhisperDockerError(
      'Docker container controls are disabled (DOCKER_PROXY_URL is not configured).',
      503
    );
  }

  const fetchFn = options?.fetchFn ?? fetch;
  const selfHostname = options?.selfHostname ?? hostname();

  let byService: Map<string, DockerContainerListItem>;
  try {
    const fetched = await fetchScopedDockerContainers({
      proxyUrl,
      configuredProject: config.DOCKER_COMPOSE_PROJECT,
      selfHostname,
      fetchFn,
      signal: options?.signal,
    });
    byService = fetched.byService;
  } catch (err) {
    if (err instanceof WhisperDockerError) throw err;
    const msg = err instanceof Error ? err.message : 'Docker proxy unreachable';
    throw new WhisperDockerError(`Docker proxy is unreachable: ${msg}`, 503);
  }

  const target = byService.get(spec.serviceName);
  if (!target?.Id) {
    throw new WhisperDockerError(
      `${spec.label} container has not been created yet. Create it once with \`docker compose --profile ${spec.profile} up -d\` (or \`./dev up ${spec.devFlag}\`).`,
      404
    );
  }

  const endpoint =
    action === 'start'
      ? `${proxyUrl}/containers/${encodeURIComponent(target.Id)}/start`
      : `${proxyUrl}/containers/${encodeURIComponent(target.Id)}/stop?t=10`;
  const timeoutMs = action === 'start' ? START_TIMEOUT_MS : STOP_TIMEOUT_MS;
  const { signal, cleanup } = combineSignals(timeoutMs, options?.signal);

  let changed = false;
  try {
    const res = await fetchFn(endpoint, { method: 'POST', signal });
    if (res.status === 204 || res.status === 200) {
      changed = true;
    } else if (res.status === 304) {
      changed = false;
    } else if (res.status === 403) {
      throw new WhisperDockerError(
        `Docker proxy denied '${action}' permission for ${spec.label}. Ensure the allowlisted docker-proxy sidecar is running for this Compose project.`,
        502
      );
    } else {
      const body = await readBoundedResponseText(res).catch(() => '');
      const detail = extractDockerErrorMessage(body, `HTTP ${res.status}`);
      throw new WhisperDockerError(`Failed to ${action} ${spec.label}: ${detail}`, 502);
    }
  } catch (err) {
    if (err instanceof WhisperDockerError) throw err;
    const msg = err instanceof Error ? err.message : `Failed to ${action} ${spec.label}`;
    throw new WhisperDockerError(`Failed to ${action} ${spec.label}: ${msg}`, 502);
  } finally {
    cleanup();
  }

  const list = await listWhisperContainers(config, options);
  const updatedContainer = list.containers.find((c) => c.id === id) ?? {
    ...spec,
    state: action === 'start' ? 'running' : 'stopped',
    dockerState: action === 'start' ? 'running' : 'exited',
    statusText: null,
    containerName: target.Names?.[0]?.replace(/^\/+/, '') ?? null,
    canStart: action === 'stop',
    canStop: action === 'start',
  };

  return { changed, container: updatedContainer, list };
}
