import { type MutableRefObject, useCallback } from 'react';
import { playerApi } from '../../lib/api/player';
import {
  generateUuid,
  MAX_SINGLE_DELTA_SEC,
  MIN_SESSION_PERSIST_SEC,
  SESSION_COALESCE_MS,
} from '../../lib/player-preferences';

export interface ListeningSessionState {
  id: string;
  bookId: string;
  startedAtIso: string;
  startPositionSec: number;
  accumulatedSec: number;
  playingSinceMs: number | null;
  lastActivityMs: number;
  lastFlushedSec: number;
}

import type { BookDetail } from '../../types/api';
import { PENDING_SYNC_CHANGED_EVENT } from '../DownloadsContext';

interface UseListeningSessionOptions {
  bookRef: MutableRefObject<BookDetail | null>;
  isPreviewOnlyRef: MutableRefObject<boolean>;
  playbackRateRef: MutableRefObject<number>;
  listeningSessionRef: MutableRefObject<ListeningSessionState | null>;
  getCurrentOverallPos: () => number;
  loadOfflineDb: () => Promise<typeof import('../../lib/offline-db')>;
}

export function useListeningSession({
  bookRef,
  isPreviewOnlyRef,
  playbackRateRef,
  listeningSessionRef,
  getCurrentOverallPos,
  loadOfflineDb,
}: UseListeningSessionOptions) {
  const commitListeningDelta = useCallback(
    (pauseAfter = false) => {
      const s = listeningSessionRef.current;
      if (!s) return;
      const now = Date.now();
      if (s.playingSinceMs !== null) {
        const elapsedSec = Math.max(0, (now - s.playingSinceMs) / 1000);
        const safeDelta = Math.min(elapsedSec, MAX_SINGLE_DELTA_SEC);
        s.accumulatedSec += safeDelta;
        s.lastActivityMs = now;
        s.playingSinceMs = pauseAfter ? null : now;
      } else if (pauseAfter) {
        s.playingSinceMs = null;
      }
    },
    [listeningSessionRef]
  );

  const flushListeningSession = useCallback(
    async (opts?: { force?: boolean; keepalive?: boolean; clearAfter?: boolean }) => {
      if (isPreviewOnlyRef.current) return;
      const s = listeningSessionRef.current;
      if (!s) return;
      commitListeningDelta(Boolean(opts?.clearAfter));

      const totalSec = Math.round(s.accumulatedSec * 100) / 100;
      const shouldSend =
        totalSec >= MIN_SESSION_PERSIST_SEC && (opts?.force || totalSec - s.lastFlushedSec >= 10);

      if (shouldSend) {
        const payload = {
          bookId: s.bookId,
          startedAt: s.startedAtIso,
          endedAt: new Date().toISOString(),
          timeListeningSec: totalSec,
          startPositionSec: Number(s.startPositionSec.toFixed(2)),
          endPositionSec: Number(getCurrentOverallPos().toFixed(2)),
          playbackRate: playbackRateRef.current,
        };
        s.lastFlushedSec = totalSec;

        if (opts?.keepalive) {
          const queueOffline = async () => {
            try {
              const { savePendingSession } = await loadOfflineDb();
              await savePendingSession({ id: s.id, ...payload });
              window.dispatchEvent(new CustomEvent(PENDING_SYNC_CHANGED_EVENT));
            } catch {
              // ignore
            }
          };
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            void queueOffline();
          } else {
            void fetch(`/api/stats/sessions/${s.id}`, {
              method: 'PUT',
              credentials: 'include',
              keepalive: true,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
            })
              .then((res) => {
                if (!res.ok) void queueOffline();
              })
              .catch(() => {
                void queueOffline();
              });
          }
        } else {
          try {
            await playerApi.upsertListeningSession(s.id, payload);
          } catch {
            const { savePendingSession } = await loadOfflineDb();
            await savePendingSession({ id: s.id, ...payload });
            window.dispatchEvent(new CustomEvent(PENDING_SYNC_CHANGED_EVENT));
          }
        }
      }

      if (opts?.clearAfter && listeningSessionRef.current === s) {
        listeningSessionRef.current = null;
      }
    },
    [
      commitListeningDelta,
      getCurrentOverallPos,
      isPreviewOnlyRef,
      listeningSessionRef,
      loadOfflineDb,
      playbackRateRef,
    ]
  );

  const ensureListeningSessionRunning = useCallback(() => {
    const activeBook = bookRef.current;
    if (!activeBook || isPreviewOnlyRef.current) return;
    const now = Date.now();
    const existing = listeningSessionRef.current;

    if (
      existing &&
      existing.bookId === activeBook.id &&
      now - existing.lastActivityMs <= SESSION_COALESCE_MS
    ) {
      if (existing.playingSinceMs === null) {
        existing.playingSinceMs = now;
      }
      existing.lastActivityMs = now;
      return;
    }

    // Flush any previous session from another book or expired idle gap
    if (existing) {
      void flushListeningSession({ force: true, clearAfter: true });
    }

    listeningSessionRef.current = {
      id: generateUuid(),
      bookId: activeBook.id,
      startedAtIso: new Date(now).toISOString(),
      startPositionSec: getCurrentOverallPos(),
      accumulatedSec: 0,
      playingSinceMs: now,
      lastActivityMs: now,
      lastFlushedSec: 0,
    };
  }, [bookRef, flushListeningSession, getCurrentOverallPos, isPreviewOnlyRef, listeningSessionRef]);

  return {
    commitListeningDelta,
    flushListeningSession,
    ensureListeningSessionRunning,
  };
}
