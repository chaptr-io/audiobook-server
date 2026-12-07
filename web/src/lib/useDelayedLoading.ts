import { useEffect, useState } from 'react';

/**
 * Delays showing a loading indicator by `delayMs` so fast responses
 * complete without flashing a spinner or skeleton.
 */
export function useDelayedLoading(loading: boolean, delayMs = 150): boolean {
  const [visible, setVisible] = useState(() => loading && delayMs <= 0);

  useEffect(() => {
    if (!loading) {
      setVisible(false);
      return;
    }

    if (delayMs <= 0) {
      setVisible(true);
      return;
    }

    const timer = window.setTimeout(() => {
      setVisible(true);
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [loading, delayMs]);

  return loading && (delayMs <= 0 || visible);
}
