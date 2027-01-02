import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../../lib/api';
import type { BatchJob } from '../../../types/api';

interface DetectedChapter {
  title: string;
  startSec: number;
}

interface UseSilenceDetectJobParams {
  isOpen: boolean;
  bookId: string;
  onBatchJobStarted?: (job: BatchJob) => void;
  onDetected: (chapters: DetectedChapter[], silenceCount: number, fromRecent: boolean) => void;
  onInfo: (message: string | null) => void;
  onError: (message: string | null) => void;
}

export function useSilenceDetectJob({
  isOpen,
  bookId,
  onBatchJobStarted,
  onDetected,
  onInfo,
  onError,
}: UseSilenceDetectJobParams) {
  const [detecting, setDetecting] = useState(false);
  const [silenceJobId, setSilenceJobId] = useState<string | null>(null);

  const callbacksRef = useRef({ onBatchJobStarted, onDetected, onInfo, onError });
  callbacksRef.current = { onBatchJobStarted, onDetected, onInfo, onError };

  // Check for active or recently completed silence detection whenever modal opens or book changes
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void api
      .getLatestSilenceDetect(bookId)
      .then((res) => {
        if (cancelled) return;
        if (res.status === 'running') {
          callbacksRef.current.onBatchJobStarted?.(res.job);
          setSilenceJobId(res.job.jobId);
          setDetecting(true);
          callbacksRef.current.onInfo(
            'Silence detection is running in the background. You can close this modal and return when it finishes.'
          );
        } else if (res.status === 'completed') {
          setSilenceJobId(null);
          setDetecting(false);
          callbacksRef.current.onDetected(res.chapters, res.silenceCount, true);
        }
      })
      .catch(() => {
        // Ignore transient lookup errors on modal open
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, bookId]);

  useEffect(() => {
    if (!silenceJobId || !isOpen) return;
    let cancelled = false;
    let timer: number | null = null;

    const poll = async () => {
      try {
        const job = await api.getBatchJob(silenceJobId);
        if (cancelled) return;
        callbacksRef.current.onBatchJobStarted?.(job);
        if (job.status === 'running' || job.status === 'cancelling') {
          timer = window.setTimeout(() => void poll(), 1000);
          return;
        }
        setSilenceJobId(null);
        setDetecting(false);
        if (job.status === 'completed') {
          const res = await api.getSilenceDetectResult(bookId, job.jobId);
          if (cancelled) return;
          callbacksRef.current.onDetected(res.chapters, res.silenceCount, false);
        } else if (job.status === 'cancelled') {
          callbacksRef.current.onInfo('Silence detection cancelled.');
        } else {
          callbacksRef.current.onError(job.error || 'Silence detection failed');
        }
      } catch (err) {
        if (cancelled) return;
        setSilenceJobId(null);
        setDetecting(false);
        callbacksRef.current.onError(
          err instanceof Error ? err.message : 'Silence detection failed'
        );
      }
    };

    timer = window.setTimeout(() => void poll(), 750);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [silenceJobId, isOpen, bookId]);

  const startDetectSilence = useCallback(
    async (params: { noiseDb: string; minSilenceSec: string; minChapterSec: string }) => {
      callbacksRef.current.onError(null);
      callbacksRef.current.onInfo(null);
      setDetecting(true);
      try {
        const job = await api.detectSilenceChapters(bookId, {
          noiseDb: Number.parseFloat(params.noiseDb) || -35,
          minSilenceSec: Number.parseFloat(params.minSilenceSec) || 2.0,
          minChapterSec: Number.parseFloat(params.minChapterSec) || 120,
        });
        callbacksRef.current.onBatchJobStarted?.(job);
        setSilenceJobId(job.jobId);
        callbacksRef.current.onInfo(
          'Silence detection started in the background. You can close this modal and return when it finishes.'
        );
      } catch (err) {
        callbacksRef.current.onError(
          err instanceof Error ? err.message : 'Silence detection failed'
        );
        setDetecting(false);
      }
    },
    [bookId]
  );

  return { detecting, silenceJobId, startDetectSilence };
}
