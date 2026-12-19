import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

export interface HeaderBackConfig {
  /** Route path to navigate to (renders a Link). */
  to?: string;
  /** Custom click handler (renders a button). Takes precedence over `to` when provided. */
  onClick?: () => void;
  /** Accessible label and tooltip (e.g. "Back to Authors", "Back"). */
  label: string;
  /** Disable the back action (e.g. while saving/starting an operation). */
  disabled?: boolean;
}

interface HeaderBackEntry {
  to?: string;
  onClick?: () => void;
  label: string;
  disabled?: boolean;
}

interface HeaderBackActionsContextValue {
  setBackEntry: (id: symbol, entry: HeaderBackEntry | null) => void;
  clearBackEntry: (id: symbol) => void;
}

const HeaderBackStateContext = createContext<HeaderBackEntry | null>(null);
const HeaderBackActionsContext = createContext<HeaderBackActionsContextValue>({
  setBackEntry: () => {},
  clearBackEntry: () => {},
});

interface HeaderBackProviderProps {
  /** Optional initial back entry (useful for static/SSR unit tests). */
  initialBack?: HeaderBackConfig | null;
  children: ReactNode;
}

export function HeaderBackProvider({ initialBack = null, children }: HeaderBackProviderProps) {
  const entriesRef = useRef<Map<symbol, HeaderBackEntry | null>>(new Map());
  const [activeBack, setActiveBack] = useState<HeaderBackEntry | null>(initialBack);

  const recomputeActiveBack = useCallback(() => {
    let latest: HeaderBackEntry | null = null;
    for (const entry of entriesRef.current.values()) {
      if (entry) {
        latest = entry;
      }
    }
    setActiveBack((prev) => {
      if (prev === latest) return prev;
      if (
        prev &&
        latest &&
        prev.to === latest.to &&
        prev.label === latest.label &&
        Boolean(prev.disabled) === Boolean(latest.disabled) &&
        prev.onClick === latest.onClick
      ) {
        return prev;
      }
      return latest;
    });
  }, []);

  const setBackEntry = useCallback(
    (id: symbol, entry: HeaderBackEntry | null) => {
      // Re-insert so the most recently mounted/updated page wins during route transitions.
      entriesRef.current.delete(id);
      entriesRef.current.set(id, entry);
      recomputeActiveBack();
    },
    [recomputeActiveBack]
  );

  const clearBackEntry = useCallback(
    (id: symbol) => {
      if (entriesRef.current.delete(id)) {
        recomputeActiveBack();
      }
    },
    [recomputeActiveBack]
  );

  const actionsValue = useMemo<HeaderBackActionsContextValue>(
    () => ({
      setBackEntry,
      clearBackEntry,
    }),
    [setBackEntry, clearBackEntry]
  );

  return (
    <HeaderBackActionsContext.Provider value={actionsValue}>
      <HeaderBackStateContext.Provider value={activeBack}>
        {children}
      </HeaderBackStateContext.Provider>
    </HeaderBackActionsContext.Provider>
  );
}

/**
 * Registers a back action for the current page so `AppHeader` turns its upper-left
 * Home icon into a Back button while this page is mounted.
 */
export function useHeaderBackAction(config: HeaderBackConfig | null) {
  const { setBackEntry, clearBackEntry } = useContext(HeaderBackActionsContext);
  const entryIdRef = useRef<symbol | null>(null);
  if (entryIdRef.current === null) {
    entryIdRef.current = Symbol('header-back');
  }

  const onClickRef = useRef(config?.onClick);
  onClickRef.current = config?.onClick;
  const hasOnClick = Boolean(config?.onClick);
  const stableOnClick = useCallback(() => {
    onClickRef.current?.();
  }, []);

  const enabled = config !== null;
  const to = config?.to;
  const label = config?.label ?? 'Back';
  const disabled = Boolean(config?.disabled);

  useEffect(() => {
    const id = entryIdRef.current;
    if (!id) return;
    if (!enabled) {
      setBackEntry(id, null);
      return;
    }
    setBackEntry(id, {
      to,
      onClick: hasOnClick ? stableOnClick : undefined,
      label,
      disabled,
    });
  }, [enabled, to, hasOnClick, stableOnClick, label, disabled, setBackEntry]);

  useEffect(() => {
    const id = entryIdRef.current;
    return () => {
      if (id) {
        clearBackEntry(id);
      }
    };
  }, [clearBackEntry]);
}

export function useHeaderBackState(): HeaderBackConfig | null {
  return useContext(HeaderBackStateContext);
}
