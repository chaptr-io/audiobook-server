import { hostname } from 'node:os';

export const ALLOWED_WHISPER_SERVICES = new Set<string>([
  'whisper',
  'whisper-nvidia',
  'whisper-vulkan',
]);

const CONTAINER_ID_RE = /^[A-Za-z0-9_.-]{1,128}$/;
const VERSION_PREFIX_RE = /^\/v\d+\.\d+(?=\/)/;
const MAX_SOCKET_RESPONSE_BYTES = 2 * 1024 * 1024;
const DEFAULT_STOP_TIMEOUT_SEC = 10;
const MIN_STOP_TIMEOUT_SEC = 1;
const MAX_STOP_TIMEOUT_SEC = 30;

interface DockerListItem {
  Id?: string;
  Names?: string[];
  State?: string;
  Status?: string;
  Labels?: Record<string, string>;
}

interface DockerInspectResponse {
  Id?: string;
  Config?: {
    Labels?: Record<string, string>;
  };
}

export interface DockerProxyDeps {
  socketPath?: string;
  configuredProject?: string | null;
  selfHostname?: string;
  fetchUnix?: (path: string, init?: RequestInit) => Promise<Response>;
}

function jsonError(status: number, message: string): Response {
  return new Response(JSON.stringify({ message }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function stripApiVersionPrefix(pathname: string): string {
  return pathname.replace(VERSION_PREFIX_RE, '');
}

function isAllowedWhisperContainer(
  labels: Record<string, string> | undefined,
  composeProject: string | null
): boolean {
  const service = labels?.['com.docker.compose.service']?.trim();
  if (!service || !ALLOWED_WHISPER_SERVICES.has(service)) {
    return false;
  }
  if (composeProject) {
    const project = labels?.['com.docker.compose.project']?.trim();
    if (project !== composeProject) {
      return false;
    }
  }
  return true;
}

function clampStopTimeout(raw: string | null): number {
  if (!raw) return DEFAULT_STOP_TIMEOUT_SEC;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return DEFAULT_STOP_TIMEOUT_SEC;
  return Math.max(MIN_STOP_TIMEOUT_SEC, Math.min(MAX_STOP_TIMEOUT_SEC, parsed));
}

async function readJsonLimited<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_SOCKET_RESPONSE_BYTES) {
    throw new Error('Docker socket response exceeded maximum size');
  }
  return JSON.parse(text) as T;
}

function defaultFetchUnix(
  socketPath: string
): (path: string, init?: RequestInit) => Promise<Response> {
  return (path: string, init?: RequestInit) => {
    const opts = {
      ...init,
      unix: socketPath,
    } as RequestInit & { unix: string };
    return fetch(`http://localhost${path}`, opts);
  };
}

function safeDecodeContainerId(raw: string): string | null {
  try {
    const decoded = decodeURIComponent(raw);
    if (decoded === '.' || decoded === '..') return null;
    return CONTAINER_ID_RE.test(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

/**
 * Minimal allowlisted Docker Engine socket proxy (`F-02`).
 * Permits ONLY:
 * - `GET /containers/json` (filtered to own Compose project + Whisper services)
 * - `GET /containers/{id}/json` (returns ONLY `Config.Labels['com.docker.compose.project']`)
 * - `POST /containers/{id}/start` & `POST /containers/{id}/stop` (verified Whisper containers only)
 * Every other method or path (including `/containers/create`, `DELETE`, `exec`, images, volumes)
 * returns `403 Forbidden`.
 */
export function createDockerProxyHandler(deps: DockerProxyDeps = {}) {
  const socketPath = deps.socketPath ?? process.env.DOCKER_SOCKET_PATH ?? '/var/run/docker.sock';
  const fetchUnix = deps.fetchUnix ?? defaultFetchUnix(socketPath);
  const configuredProject =
    deps.configuredProject !== undefined
      ? deps.configuredProject?.trim() || null
      : process.env.DOCKER_COMPOSE_PROJECT?.trim() || null;
  const selfHostname = deps.selfHostname ?? hostname();

  let cachedProject: string | null | undefined = configuredProject ?? undefined;

  async function resolveComposeProject(): Promise<string | null> {
    if (cachedProject !== undefined) return cachedProject;
    if (!selfHostname || !CONTAINER_ID_RE.test(selfHostname)) {
      cachedProject = null;
      return null;
    }
    try {
      const res = await fetchUnix(`/containers/${encodeURIComponent(selfHostname)}/json`, {
        method: 'GET',
      });
      if (!res.ok) {
        if (res.status === 404) {
          cachedProject = null;
        }
        return null;
      }
      const data = await readJsonLimited<DockerInspectResponse>(res);
      const project = data.Config?.Labels?.['com.docker.compose.project']?.trim() || null;
      cachedProject = project;
      return project;
    } catch {
      return null;
    }
  }

  return async function handleRequest(req: Request): Promise<Response> {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(req.url);
    } catch {
      return jsonError(400, 'Invalid request URL');
    }

    const rawPath = parsedUrl.pathname;
    if (rawPath.includes('..') || rawPath.toLowerCase().includes('%2f') || rawPath.includes('\\')) {
      return jsonError(403, 'Forbidden Docker API path');
    }

    const path = stripApiVersionPrefix(rawPath);
    const method = req.method.toUpperCase();

    if (method === 'GET' && path === '/health') {
      return new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // 1. GET /containers/json
    if (method === 'GET' && path === '/containers/json') {
      const composeProject = await resolveComposeProject();
      const all =
        parsedUrl.searchParams.get('all') === '1' || parsedUrl.searchParams.get('all') === 'true';
      const upstreamPath = all ? '/containers/json?all=1' : '/containers/json';
      let res: Response;
      try {
        res = await fetchUnix(upstreamPath, { method: 'GET' });
      } catch (err) {
        return jsonError(502, err instanceof Error ? err.message : 'Docker socket error');
      }
      if (!res.ok) {
        return jsonError(res.status, `Docker socket returned HTTP ${res.status}`);
      }
      const items = await readJsonLimited<DockerListItem[]>(res);
      const filtered = (Array.isArray(items) ? items : [])
        .filter((item) => isAllowedWhisperContainer(item.Labels, composeProject))
        .map((item) => ({
          Id: item.Id,
          Names: item.Names,
          State: item.State,
          Status: item.Status,
          Labels: {
            ...(item.Labels?.['com.docker.compose.project']
              ? { 'com.docker.compose.project': item.Labels['com.docker.compose.project'] }
              : {}),
            ...(item.Labels?.['com.docker.compose.service']
              ? { 'com.docker.compose.service': item.Labels['com.docker.compose.service'] }
              : {}),
          },
        }));
      return new Response(JSON.stringify(filtered), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // 2. GET /containers/{id}/json
    const inspectMatch = path.match(/^\/containers\/([^/]+)\/json$/);
    if (method === 'GET' && inspectMatch) {
      const id = safeDecodeContainerId(inspectMatch[1]!);
      if (!id) {
        return jsonError(400, 'Invalid container identifier');
      }
      let res: Response;
      try {
        res = await fetchUnix(`/containers/${encodeURIComponent(id)}/json`, { method: 'GET' });
      } catch (err) {
        return jsonError(502, err instanceof Error ? err.message : 'Docker socket error');
      }
      if (!res.ok) {
        return jsonError(res.status, `Docker socket returned HTTP ${res.status}`);
      }
      const data = await readJsonLimited<DockerInspectResponse>(res);
      const project = data.Config?.Labels?.['com.docker.compose.project']?.trim() || null;
      const sanitized = {
        Config: {
          Labels: project ? { 'com.docker.compose.project': project } : {},
        },
      };
      return new Response(JSON.stringify(sanitized), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // 3. POST /containers/{id}/(start|stop)
    const actionMatch = path.match(/^\/containers\/([^/]+)\/(start|stop)$/);
    if (method === 'POST' && actionMatch) {
      const id = safeDecodeContainerId(actionMatch[1]!);
      const action = actionMatch[2]! as 'start' | 'stop';
      if (!id) {
        return jsonError(400, 'Invalid container identifier');
      }
      const composeProject = await resolveComposeProject();
      let inspectRes: Response;
      try {
        inspectRes = await fetchUnix(`/containers/${encodeURIComponent(id)}/json`, {
          method: 'GET',
        });
      } catch (err) {
        return jsonError(502, err instanceof Error ? err.message : 'Docker socket error');
      }
      if (!inspectRes.ok) {
        return jsonError(inspectRes.status, `Docker socket returned HTTP ${inspectRes.status}`);
      }
      const inspected = await readJsonLimited<DockerInspectResponse>(inspectRes);
      if (!isAllowedWhisperContainer(inspected.Config?.Labels, composeProject)) {
        return jsonError(403, 'Target container is not an allowed Whisper service');
      }

      const targetPath =
        action === 'start'
          ? `/containers/${encodeURIComponent(id)}/start`
          : `/containers/${encodeURIComponent(id)}/stop?t=${clampStopTimeout(parsedUrl.searchParams.get('t'))}`;
      let actionRes: Response;
      try {
        actionRes = await fetchUnix(targetPath, { method: 'POST' });
      } catch (err) {
        return jsonError(502, err instanceof Error ? err.message : 'Docker socket error');
      }
      if (actionRes.status === 204 || actionRes.status === 304) {
        return new Response(null, { status: actionRes.status });
      }
      const bodyText = await actionRes.text().catch(() => '');
      return new Response(bodyText, {
        status: actionRes.status,
        headers: {
          'Content-Type': actionRes.headers.get('content-type') ?? 'application/json',
        },
      });
    }

    return jsonError(403, 'Forbidden Docker API endpoint');
  };
}

if (import.meta.main) {
  const port = Number.parseInt(process.env.PORT ?? '2375', 10);
  const handler = createDockerProxyHandler();
  const server = Bun.serve({
    hostname: '0.0.0.0',
    port: Number.isFinite(port) && port > 0 ? port : 2375,
    fetch: handler,
  });
  console.log(`Allowlisted Whisper docker-proxy listening on http://0.0.0.0:${server.port}`);
}
