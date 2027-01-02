import type { MutableRefObject } from 'react';

export interface CatalogToastSharedOptions {
  liveConnectedRef: MutableRefObject<boolean>;
  loadAllRef: MutableRefObject<() => Promise<void>>;
  loadLibrariesRef: MutableRefObject<() => Promise<void>>;
  bumpRefreshKey: () => void;
}
