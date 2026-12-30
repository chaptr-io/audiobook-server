import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Container,
  Copy,
  Loader2,
  Play,
  RefreshCw,
  Square,
} from 'lucide-react';
import { useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { useAppQuery, useAppQueryClient } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import type {
  WhisperContainerId,
  WhisperContainersResponse,
  WhisperContainerStatus,
} from '../../types/api';

interface WhisperContainersPanelProps {
  activeBackendId: WhisperContainerId;
}

function getStateBadge(state: WhisperContainerStatus['state']): {
  label: string;
  dotClass: string;
  pillClass: string;
} {
  switch (state) {
    case 'running':
      return {
        label: 'Running',
        dotClass: 'bg-emerald-400',
        pillClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
      };
    case 'starting':
      return {
        label: 'Starting',
        dotClass: 'bg-amber-400 animate-pulse',
        pillClass: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
      };
    case 'stopped':
      return {
        label: 'Stopped',
        dotClass: 'bg-stone-500',
        pillClass: 'border-stone-700 bg-stone-800/80 text-stone-300',
      };
    case 'not_created':
      return {
        label: 'Not created',
        dotClass: 'bg-stone-600',
        pillClass: 'border-stone-800 bg-stone-900 text-stone-400',
      };
    default:
      return {
        label: 'Error',
        dotClass: 'bg-red-400',
        pillClass: 'border-red-500/30 bg-red-500/10 text-red-300',
      };
  }
}

export function WhisperContainersPanel({ activeBackendId }: WhisperContainersPanelProps) {
  const queryClient = useAppQueryClient();
  const [open, setOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<{
    id: WhisperContainerId;
    action: 'start' | 'stop';
  } | null>(null);
  const [copiedId, setCopiedId] = useState<WhisperContainerId | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(
    null
  );

  const containersQuery = useAppQuery({
    queryKey: queryKeys.admin.whisperContainers(),
    queryFn: () => api.getWhisperContainers(),
    staleTime: 10_000,
  });

  const handleAction = async (container: WhisperContainerStatus, action: 'start' | 'stop') => {
    if (pendingAction) return;
    setPendingAction({ id: container.id, action });
    setFeedback(null);
    try {
      const res = await api.controlWhisperContainer(container.id, action);
      const nextData: WhisperContainersResponse = {
        available: res.available,
        reason: res.reason,
        composeProject: res.composeProject,
        containers: res.containers,
      };
      queryClient.setQueryData(queryKeys.admin.whisperContainers(), nextData);
      setFeedback({
        kind: 'success',
        text: res.changed
          ? `${action === 'start' ? 'Started' : 'Stopped'} ${container.label}.`
          : `${container.label} was already ${action === 'start' ? 'running' : 'stopped'}.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text:
          err instanceof ApiError
            ? err.message
            : `Failed to ${action} ${container.label} container`,
      });
    } finally {
      setPendingAction(null);
    }
  };

  const handleCopyCommand = async (id: WhisperContainerId, command: string) => {
    try {
      await navigator.clipboard?.writeText(command);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 2000);
    } catch {
      // Clipboard API may be unavailable in insecure contexts
    }
  };

  const data = containersQuery.data;
  const isInitialLoading = containersQuery.isLoading && !data;
  const configuredContainers = data ? data.containers.filter((c) => c.state !== 'not_created') : [];
  // Show all existing (created) Whisper containers; also keep the currently selected
  // backend visible if it hasn't been created yet so its one-time setup command is accessible.
  const visibleContainers = data
    ? data.containers.filter((c) => c.state !== 'not_created' || c.id === activeBackendId)
    : [];
  const runningCount = configuredContainers.filter(
    (c) => c.state === 'running' || c.state === 'starting'
  ).length;
  const headerSummary = isInitialLoading
    ? 'Checking…'
    : containersQuery.isError
      ? 'Error'
      : data && !data.available
        ? 'Unavailable'
        : configuredContainers.length === 0
          ? 'None created'
          : runningCount > 0
            ? `${runningCount} running`
            : 'All stopped';

  return (
    <div className="overflow-hidden rounded-xl border border-stone-800 bg-stone-950/60">
      <div className="flex items-stretch">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-left transition hover:bg-stone-900/50"
        >
          <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-stone-200">
            <Container className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
            <span className="truncate">Whisper Containers</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                runningCount > 0
                  ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'bg-stone-800/90 text-stone-400'
              }`}
            >
              {headerSummary}
            </span>
            {open ? (
              <ChevronUp className="h-3.5 w-3.5 text-stone-400" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-stone-400" aria-hidden="true" />
            )}
          </div>
        </button>
        {open && (
          <div className="flex shrink-0 items-center pr-2.5">
            <button
              type="button"
              disabled={containersQuery.isFetching || pendingAction !== null}
              onClick={() => void containersQuery.refetch()}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-stone-800 bg-stone-900 px-2 py-1 text-[11px] font-medium text-stone-300 transition hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
              title="Refresh Whisper container statuses"
              aria-label="Refresh Whisper container statuses"
            >
              <RefreshCw
                className={`h-3 w-3 ${containersQuery.isFetching ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        )}
      </div>

      {open && (
        <div className="space-y-2.5 border-t border-stone-800/80 p-3">
          {isInitialLoading ? (
            <div className="flex items-center gap-2 py-2 text-xs text-stone-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>Checking Docker container status…</span>
            </div>
          ) : containersQuery.isError ? (
            <div className="flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-xs text-red-300">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {containersQuery.error instanceof ApiError
                  ? containersQuery.error.message
                  : 'Failed to load Whisper container statuses.'}
              </span>
            </div>
          ) : data ? (
            <>
              {!data.available && data.reason && (
                <div className="flex items-start gap-1.5 rounded-lg border border-stone-800 bg-stone-900/70 px-2.5 py-2 text-[11px] text-stone-400">
                  <AlertCircle
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400"
                    aria-hidden="true"
                  />
                  <span>{data.reason}</span>
                </div>
              )}

              <div className="space-y-2">
                {visibleContainers.map((container) => {
                  const badge = getStateBadge(container.state);
                  const isSelected = container.id === activeBackendId;
                  const isBusy = pendingAction?.id === container.id;
                  const setupCmd = `docker compose --profile ${container.profile} up -d`;

                  return (
                    <div
                      key={container.id}
                      className={`rounded-lg border px-3 py-2.5 transition ${
                        isSelected
                          ? 'border-amber-500/35 bg-amber-500/[0.04]'
                          : 'border-stone-800/80 bg-stone-900/50'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-medium text-stone-100">
                              {container.label}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.pillClass}`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${badge.dotClass}`}
                                aria-hidden="true"
                              />
                              {badge.label}
                            </span>
                            {isSelected && (
                              <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                                Selected
                              </span>
                            )}
                          </div>

                          {container.statusText ? (
                            <p className="mt-0.5 truncate text-[11px] text-stone-400">
                              {container.statusText}
                              {container.containerName ? ` · ${container.containerName}` : ''}
                            </p>
                          ) : container.state === 'not_created' ? (
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-stone-400">
                              <span>Create once:</span>
                              <code className="max-w-full overflow-x-auto rounded bg-stone-900 px-1.5 py-0.5 font-mono text-[10px] text-stone-200">
                                {setupCmd}
                              </code>
                              <button
                                type="button"
                                onClick={() => void handleCopyCommand(container.id, setupCmd)}
                                className="inline-flex items-center gap-1 rounded border border-stone-700 bg-stone-900 px-1.5 py-0.5 text-[10px] text-stone-300 transition hover:border-stone-600 hover:text-stone-100"
                                aria-label={`Copy setup command for ${container.label}`}
                              >
                                {copiedId === container.id ? (
                                  <>
                                    <Check className="h-2.5 w-2.5 text-emerald-400" />
                                    <span className="text-emerald-300">Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-2.5 w-2.5" />
                                    <span>Copy</span>
                                  </>
                                )}
                              </button>
                            </div>
                          ) : null}
                        </div>

                        {data.available && (container.canStart || container.canStop) && (
                          <div className="shrink-0">
                            {container.canStop ? (
                              <button
                                type="button"
                                disabled={pendingAction !== null}
                                onClick={() => void handleAction(container, 'stop')}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-xs font-medium text-red-300 transition hover:bg-red-500/20 disabled:opacity-50"
                              >
                                {isBusy && pendingAction?.action === 'stop' ? (
                                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                ) : (
                                  <Square className="h-3 w-3" aria-hidden="true" />
                                )}
                                <span>
                                  {isBusy && pendingAction?.action === 'stop'
                                    ? 'Stopping…'
                                    : 'Stop'}
                                </span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={pendingAction !== null}
                                onClick={() => void handleAction(container, 'start')}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
                              >
                                {isBusy && pendingAction?.action === 'start' ? (
                                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                ) : (
                                  <Play className="h-3 w-3" aria-hidden="true" />
                                )}
                                <span>
                                  {isBusy && pendingAction?.action === 'start'
                                    ? 'Starting…'
                                    : 'Start'}
                                </span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {feedback && (
                <div
                  role="status"
                  className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs ${
                    feedback.kind === 'success'
                      ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                      : 'border border-red-500/30 bg-red-500/10 text-red-300'
                  }`}
                >
                  {feedback.kind === 'success' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span>{feedback.text}</span>
                </div>
              )}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
