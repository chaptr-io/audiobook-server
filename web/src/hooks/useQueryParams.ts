import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type Location, useLocation, useSearchParams } from 'react-router-dom';

export interface QueryParamParser<T> {
  /** Parse a raw query value (or null when absent) into a typed value. */
  parse: (raw: string | null) => T;
  /** Serialize a typed value to a query string value, or return null to omit/delete the key. */
  serialize: (value: T) => string | null;
}

export interface SetQueryParamOptions {
  /**
   * When true, replaces the current history entry instead of pushing.
   * Defaults to false (push), matching React Router and `.agents/rules/web.md`.
   */
  replace?: boolean;
}

export interface UseDebouncedQueryParamOptions {
  /** Debounce delay in ms before syncing typed input to the URL (default: 250). */
  debounceMs?: number;
}

export interface DebouncedQueryParamState {
  /** Immediate controlled input value (updates synchronously on keystroke). */
  inputValue: string;
  /** Committed trimmed URL value, suitable for query keys / fetches. */
  committedValue: string;
  /** Update inputValue synchronously and schedule a debounced URL sync (replace). */
  setInputValue: (next: string) => void;
  /** Cancel any pending debounce and immediately commit the current inputValue to the URL. */
  commit: () => void;
  /** Cancel any pending debounce, clear inputValue, and remove the param from the URL immediately. */
  clear: () => void;
}

export function stringParam(options?: { trim?: boolean }): QueryParamParser<string> {
  const trim = options?.trim ?? false;
  return {
    parse: (raw) => (trim ? (raw ?? '').trim() : (raw ?? '')),
    serialize: (value) => {
      const out = trim ? value.trim() : value;
      return out ? out : null;
    },
  };
}

export function enumParam<const T extends readonly string[], D extends T[number] | '' | null>(
  values: T,
  defaultValue: D
): QueryParamParser<T[number] | D> {
  const allowed = new Set<string>(values);
  return {
    parse: (raw) => (raw !== null && allowed.has(raw) ? (raw as T[number]) : defaultValue),
    serialize: (value) => {
      if (value === null || value === '' || value === defaultValue) return null;
      return value;
    },
  };
}

const TRIMMED_STRING_PARAM = stringParam({ trim: true });

function applyQueryUpdates(
  prev: URLSearchParams,
  updates: ReadonlyArray<readonly [string, string | null]>
): URLSearchParams {
  const next = new URLSearchParams(prev);
  for (const [key, value] of updates) {
    if (value === null) {
      next.delete(key);
    } else {
      next.set(key, value);
    }
  }
  return next;
}

function hasQueryDiff(
  current: URLSearchParams,
  updates: ReadonlyArray<readonly [string, string | null]>
): boolean {
  for (const [key, nextRaw] of updates) {
    if (current.get(key) !== nextRaw) return true;
  }
  return false;
}

const pendingSearchByLocation = new WeakMap<Location, URLSearchParams>();

function useCommitQueryUpdates() {
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const locationRef = useRef(location);
  if (locationRef.current !== location) {
    pendingSearchByLocation.delete(locationRef.current);
    locationRef.current = location;
  }
  const searchParamsRef = useRef(searchParams);
  searchParamsRef.current = searchParams;

  useEffect(() => {
    return () => {
      pendingSearchByLocation.delete(locationRef.current);
    };
  }, []);

  const commitUpdates = useCallback(
    (updates: ReadonlyArray<readonly [string, string | null]>, options?: SetQueryParamOptions) => {
      const currentLocation = locationRef.current;
      const base = pendingSearchByLocation.get(currentLocation) ?? searchParamsRef.current;
      if (updates.length === 0 || !hasQueryDiff(base, updates)) return;
      const updated = applyQueryUpdates(base, updates);
      pendingSearchByLocation.set(currentLocation, updated);
      setSearchParams(updated, { replace: options?.replace ?? false });
    },
    [setSearchParams]
  );

  return { searchParams, commitUpdates };
}

export function useQueryParam<T>(
  key: string,
  parser: QueryParamParser<T>
): [T, (next: T, options?: SetQueryParamOptions) => void] {
  const { searchParams, commitUpdates } = useCommitQueryUpdates();
  const parserRef = useRef(parser);
  parserRef.current = parser;

  const value = parser.parse(searchParams.get(key));

  const setValue = useCallback(
    (next: T, options?: SetQueryParamOptions) => {
      const nextRaw = parserRef.current.serialize(next);
      commitUpdates([[key, nextRaw]], options);
    },
    [commitUpdates, key]
  );

  return [value, setValue];
}

export function useQueryParams<T extends Record<string, unknown>>(schema: {
  readonly [K in keyof T]: QueryParamParser<T[K]>;
}): [T, (patch: Partial<T>, options?: SetQueryParamOptions) => void] {
  const { searchParams, commitUpdates } = useCommitQueryUpdates();
  const schemaRef = useRef(schema);
  schemaRef.current = schema;

  const values = useMemo(() => {
    const result = {} as T;
    for (const key of Object.keys(schema) as Array<keyof T & string>) {
      const parser = schema[key];
      if (!parser) continue;
      result[key] = parser.parse(searchParams.get(key));
    }
    return result;
  }, [schema, searchParams]);

  const setParams = useCallback(
    (patch: Partial<T>, options?: SetQueryParamOptions) => {
      const updates: Array<readonly [string, string | null]> = [];
      for (const key of Object.keys(patch) as Array<keyof T & string>) {
        const nextValue = patch[key];
        if (nextValue === undefined) continue;
        const parser = schemaRef.current[key];
        if (!parser) continue;
        updates.push([key, parser.serialize(nextValue)]);
      }
      commitUpdates(updates, options);
    },
    [commitUpdates]
  );

  return [values, setParams];
}

export function useDebouncedQueryParam(
  key: string,
  options?: UseDebouncedQueryParamOptions
): DebouncedQueryParamState {
  const debounceMs = options?.debounceMs ?? 250;

  const [committedValue, setCommittedValue] = useQueryParam(key, TRIMMED_STRING_PARAM);
  const [inputValue, setInputValueState] = useState(committedValue);

  const inputValueRef = useRef(inputValue);
  inputValueRef.current = inputValue;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevCommittedRef = useRef(committedValue);
  const lastSelfCommittedRef = useRef<string | null>(null);

  const cancelTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const commitNormalized = useCallback(
    (rawValue: string, commitOptions?: SetQueryParamOptions) => {
      const normalized = rawValue.trim();
      lastSelfCommittedRef.current = normalized !== prevCommittedRef.current ? normalized : null;
      setCommittedValue(rawValue, commitOptions);
    },
    [setCommittedValue]
  );

  useEffect(() => {
    if (prevCommittedRef.current !== committedValue) {
      prevCommittedRef.current = committedValue;
      if (lastSelfCommittedRef.current === committedValue) {
        lastSelfCommittedRef.current = null;
        return;
      }
      lastSelfCommittedRef.current = null;
      cancelTimer();
      inputValueRef.current = committedValue;
      setInputValueState(committedValue);
    }
  }, [committedValue, cancelTimer]);

  useEffect(() => cancelTimer, [key, cancelTimer]);

  const setInputValue = useCallback(
    (next: string) => {
      inputValueRef.current = next;
      setInputValueState(next);
      cancelTimer();
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        commitNormalized(next, { replace: true });
      }, debounceMs);
    },
    [cancelTimer, commitNormalized, debounceMs]
  );

  const commit = useCallback(() => {
    cancelTimer();
    commitNormalized(inputValueRef.current);
  }, [cancelTimer, commitNormalized]);

  const clear = useCallback(() => {
    cancelTimer();
    inputValueRef.current = '';
    setInputValueState('');
    commitNormalized('');
  }, [cancelTimer, commitNormalized]);

  return {
    inputValue,
    committedValue,
    setInputValue,
    commit,
    clear,
  };
}
