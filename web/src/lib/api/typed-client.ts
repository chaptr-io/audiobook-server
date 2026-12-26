import type { paths } from '../../types/api.generated';
import { apiRequest } from './client';

export type ApiPath = keyof paths;
export type ApiMethod<P extends ApiPath> = keyof paths[P] &
  ('get' | 'post' | 'put' | 'patch' | 'delete' | 'head' | 'options');
export type ApiOperation<P extends ApiPath, M extends ApiMethod<P>> = paths[P][M];

type SuccessStatus = '200' | '201' | '202' | '204';

type ExtractJsonContent<R> = R extends { content: { 'application/json': infer T } }
  ? T
  : R extends { content?: never }
    ? void
    : never;

type ExtractResponses<Op> = Op extends { responses: infer R }
  ? {
      [S in keyof R & SuccessStatus]: ExtractJsonContent<R[S]>;
    }[keyof R & SuccessStatus]
  : never;

export type ApiResponse<P extends ApiPath, M extends ApiMethod<P>> = ExtractResponses<
  ApiOperation<P, M>
>;

type RawParams<Op> = Op extends { parameters: infer P } ? P : never;

export type ApiPathParams<P extends ApiPath, M extends ApiMethod<P>> =
  RawParams<ApiOperation<P, M>> extends infer Params
    ? [Params] extends [never]
      ? never
      : 'path' extends keyof Params
        ? Exclude<Params['path'], undefined>
        : never
    : never;

export type ApiQueryParams<P extends ApiPath, M extends ApiMethod<P>> =
  RawParams<ApiOperation<P, M>> extends infer Params
    ? [Params] extends [never]
      ? never
      : 'query' extends keyof Params
        ? Exclude<Params['query'], undefined>
        : never
    : never;

type HasRequiredQuery<Op> =
  RawParams<Op> extends infer P
    ? [P] extends [never]
      ? false
      : 'query' extends keyof P
        ? undefined extends P['query']
          ? false
          : true
        : false
    : false;

export type ApiRequestBody<
  P extends ApiPath,
  M extends ApiMethod<P>,
> = 'requestBody' extends keyof ApiOperation<P, M>
  ? Exclude<ApiOperation<P, M>['requestBody'], undefined> extends {
      content: { 'application/json': infer B };
    }
    ? B
    : never
  : never;

type HasRequiredJsonBody<Op> = 'requestBody' extends keyof Op
  ? undefined extends Op['requestBody']
    ? false
    : Op['requestBody'] extends { content: { 'application/json': unknown } }
      ? true
      : false
  : false;

export interface TypedRequestTransportOptions {
  signal?: AbortSignal;
  cache?: RequestCache;
  headers?: HeadersInit;
  retryAuth?: boolean;
  timeoutMs?: number;
  formData?: FormData;
  /** Escape hatch for multi-content-type routes whose OpenAPI definition omits requestBody */
  rawJsonBody?: Record<string, unknown>;
}

type PathParamOption<P extends ApiPath, M extends ApiMethod<P>> = [ApiPathParams<P, M>] extends [
  never,
]
  ? { params?: never }
  : { params: ApiPathParams<P, M> };

type QueryParamOption<P extends ApiPath, M extends ApiMethod<P>> = [ApiQueryParams<P, M>] extends [
  never,
]
  ? { query?: never }
  : HasRequiredQuery<ApiOperation<P, M>> extends true
    ? { query: ApiQueryParams<P, M> }
    : { query?: ApiQueryParams<P, M> };

type BodyOption<P extends ApiPath, M extends ApiMethod<P>> = [ApiRequestBody<P, M>] extends [never]
  ? { body?: never }
  : HasRequiredJsonBody<ApiOperation<P, M>> extends true
    ? { body: ApiRequestBody<P, M> }
    : { body?: ApiRequestBody<P, M> };

export type TypedRequestOptions<
  P extends ApiPath,
  M extends ApiMethod<P>,
> = TypedRequestTransportOptions &
  PathParamOption<P, M> &
  QueryParamOption<P, M> &
  BodyOption<P, M>;

type HasRequiredOptions<P extends ApiPath, M extends ApiMethod<P>> = [ApiPathParams<P, M>] extends [
  never,
]
  ? HasRequiredQuery<ApiOperation<P, M>> extends true
    ? true
    : HasRequiredJsonBody<ApiOperation<P, M>> extends true
      ? true
      : false
  : true;

type TypedRequestArgs<P extends ApiPath, M extends ApiMethod<P>> =
  HasRequiredOptions<P, M> extends true
    ? [options: TypedRequestOptions<P, M>]
    : [options?: TypedRequestOptions<P, M>];

export function interpolatePath(
  template: string,
  params?: Record<string, string | number | boolean>
): string {
  return template.replace(/\{([^}]+)\}/g, (_match, key: string) => {
    const value = params?.[key];
    if (value === undefined || value === null) {
      throw new Error(`Missing required path parameter "${key}" for "${template}"`);
    }
    return encodeURIComponent(String(value));
  });
}

function serializeQueryAtom(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  return JSON.stringify(value);
}

export function appendQueryString(path: string, query?: Record<string, unknown>): string {
  if (!query) return path;
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null) {
          qs.append(key, serializeQueryAtom(item));
        }
      }
    } else {
      qs.set(key, serializeQueryAtom(value));
    }
  }
  const serialized = qs.toString();
  return serialized ? `${path}?${serialized}` : path;
}

/**
 * Type-safe HTTP request wrapper indexed directly against `paths` from `api.generated.ts`.
 * Delegates to `apiRequest` to preserve GET deduplication, retry, timeout, and 401 refresh logic.
 */
export function typedRequest<P extends ApiPath, M extends ApiMethod<P>>(
  method: M,
  path: P,
  ...args: TypedRequestArgs<P, M>
): Promise<ApiResponse<P, M>> {
  const options = args[0] as
    | (TypedRequestTransportOptions & {
        params?: Record<string, string | number | boolean>;
        query?: Record<string, unknown>;
        body?: unknown;
      })
    | undefined;

  const resolvedPath = appendQueryString(interpolatePath(path, options?.params), options?.query);
  const init: RequestInit = {};

  if (method !== 'get') {
    init.method = method.toUpperCase();
  }
  if (options?.signal !== undefined) {
    init.signal = options.signal;
  }
  if (options?.cache !== undefined) {
    init.cache = options.cache;
  }

  const jsonPayload = options?.body !== undefined ? options.body : options?.rawJsonBody;
  if (options?.formData !== undefined) {
    init.body = options.formData;
    if (options.headers !== undefined) {
      init.headers = options.headers;
    }
  } else if (jsonPayload !== undefined) {
    init.body = JSON.stringify(jsonPayload);
    if (options?.headers !== undefined) {
      const merged = new Headers(options.headers);
      if (!merged.has('Content-Type')) {
        merged.set('Content-Type', 'application/json');
      }
      init.headers = merged;
    } else {
      init.headers = { 'Content-Type': 'application/json' };
    }
  } else if (options?.headers !== undefined) {
    init.headers = options.headers;
  }

  const reqOptions: { retryAuth?: boolean; timeoutMs?: number } = {};
  if (options?.retryAuth !== undefined) {
    reqOptions.retryAuth = options.retryAuth;
  }
  if (options?.timeoutMs !== undefined) {
    reqOptions.timeoutMs = options.timeoutMs;
  }

  return apiRequest<ApiResponse<P, M>>(resolvedPath, init, reqOptions);
}
