import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

export interface UseStoredStateOptions<T extends string> {
  validate?: (raw: string) => raw is T;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
}

function getDefaultStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readStoredString<T extends string>(
  key: string,
  defaultValue: T,
  options?: UseStoredStateOptions<T>
): T {
  const storage = options?.storage === undefined ? getDefaultStorage() : options.storage;
  if (!storage) return defaultValue;
  try {
    const raw = storage.getItem(key);
    if (raw === null) return defaultValue;
    if (options?.validate) {
      return options.validate(raw) ? raw : defaultValue;
    }
    return raw as T;
  } catch {
    return defaultValue;
  }
}

export function writeStoredString(
  key: string,
  value: string,
  storage: Pick<Storage, 'setItem'> | null = getDefaultStorage()
): void {
  if (!storage) return;
  try {
    storage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

/**
 * React state backed by safe try/catch localStorage reads and writes with optional validation.
 */
export function useStoredState<T extends string>(
  key: string,
  defaultValue: T,
  options?: UseStoredStateOptions<T>
): [T, Dispatch<SetStateAction<T>>] {
  const validate = options?.validate;
  const storageOverride = options?.storage;
  const [value, setValue] = useState<T>(() =>
    readStoredString(key, defaultValue, { validate, storage: storageOverride })
  );
  const prevKeyRef = useRef(key);
  const defaultRef = useRef(defaultValue);
  defaultRef.current = defaultValue;
  const validateRef = useRef(validate);
  validateRef.current = validate;
  const storageRef = useRef(storageOverride);
  storageRef.current = storageOverride;

  useEffect(() => {
    const storage = storageRef.current === undefined ? getDefaultStorage() : storageRef.current;
    if (prevKeyRef.current !== key) {
      prevKeyRef.current = key;
      setValue(
        readStoredString(key, defaultRef.current, {
          validate: validateRef.current,
          storage,
        })
      );
      return;
    }
    writeStoredString(key, value, storage);
  }, [key, value]);

  const setStoredValue: Dispatch<SetStateAction<T>> = useCallback((action) => {
    setValue(action);
  }, []);

  return [value, setStoredValue];
}
