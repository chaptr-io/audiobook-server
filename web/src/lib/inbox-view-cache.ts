import type { InboxConfigResponse, InboxStagedItem } from '../types/api';

export interface CachedInboxViewState {
  items: InboxStagedItem[];
  scannedAt: string | null;
  config: InboxConfigResponse | null;
}

let cachedInboxViewState: CachedInboxViewState | null = null;

export function getCachedInboxViewState(): CachedInboxViewState | null {
  return cachedInboxViewState;
}

export function setCachedInboxViewState(next: CachedInboxViewState | null): void {
  cachedInboxViewState = next;
}

export function clearInboxViewCache(): void {
  cachedInboxViewState = null;
}
