import type { AppDependencies } from '../../types';
import {
  exportUserData,
  importUserData,
  LEGACY_USER_DATA_SYNC_CATEGORIES,
  UserDataExportV1Schema,
  type UserDataImportResult,
  type UserDataSyncCategory,
  type UserDataSyncMode,
} from '../user-data-sync';
import {
  type AssetTransferOutcome,
  pullRemoteAssets,
  pushLocalAssets,
  reconcileAssetStats,
} from './assets';
import {
  assertNotRedirect,
  createPinnedRemoteSyncFetch,
  createTimeoutSignal,
  extractRemoteError,
  formatHostLabel,
  formatRemoteSyncFetchError,
  REMOTE_SYNC_MAX_EXPORT_BYTES,
  RemoteSyncError,
  readJsonSafe,
  resolveRemoteSyncTarget,
  type UserDataRemoteDirection,
} from './http';

interface RemoteSyncPhaseProgressResult {
  phase: 'pull' | 'push';
  remoteUrl: string;
  remoteUsername: string;
  result: UserDataImportResult;
  assetOutcome?: AssetTransferOutcome;
}

export interface RemoteSyncProgressUpdate {
  stage: string;
  percent: number;
  completedItems?: number;
  totalItems?: number;
  currentLabel?: string | null;
  transferredBytes?: number | null;
  totalBytes?: number | null;
  transferBytesPerSec?: number | null;
  phaseResult?: RemoteSyncPhaseProgressResult;
}

interface ExecuteRemoteSyncParams {
  baseUrl: string;
  accessToken: string;
  remoteUsername: string;
  direction: UserDataRemoteDirection;
  mode: UserDataSyncMode;
  categories: UserDataSyncCategory[];
  dryRun: boolean;
  sessionId?: string | null;
  actorUsername?: string | null;
  signal?: AbortSignal;
  onProgress?: (update: RemoteSyncProgressUpdate) => void;
}

export interface ExecuteRemoteSyncOutput {
  direction: UserDataRemoteDirection;
  remoteUrl: string;
  remoteUser: { username: string };
  /** Populated for 'pull' and 'bidirectional' */
  pullResult?: UserDataImportResult;
  /** Populated for 'push' and 'bidirectional' */
  pushResult?: UserDataImportResult;
  /** Backwards-compatible primary result (pullResult for pull/bidirectional, pushResult for push) */
  result: UserDataImportResult;
}

export async function executeRemoteSyncWithToken(
  deps: AppDependencies,
  userId: string,
  params: ExecuteRemoteSyncParams
): Promise<ExecuteRemoteSyncOutput> {
  const target = await resolveRemoteSyncTarget(deps, params.baseUrl);
  const baseUrl = target.baseUrl;
  const hostLabel = formatHostLabel(baseUrl);
  const fetchImpl = createPinnedRemoteSyncFetch(deps, target.resolvedAddresses);
  const { accessToken, remoteUsername, direction, mode, categories, dryRun, onProgress } = params;
  const isBidirectional = direction === 'bidirectional';

  let pullResult: UserDataImportResult | undefined;
  let pushResult: UserDataImportResult | undefined;
  let remoteSupportedCategories: Set<string> | null = null;
  let remoteSupportsGzipImport = false;

  if (direction === 'pull' || direction === 'bidirectional') {
    onProgress?.({
      stage: `Downloading snapshot from ${hostLabel}…`,
      percent: 10,
      transferredBytes: null,
      totalBytes: null,
      transferBytesPerSec: null,
    });
    const qs = new URLSearchParams({ categories: categories.join(',') });
    let exportRes: Response;
    try {
      exportRes = await fetchImpl(`${baseUrl}/api/user-data/export?${qs.toString()}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
          'Accept-Encoding': 'gzip',
        },
        redirect: 'error',
        signal: createTimeoutSignal(params.signal, 60_000),
      });
    } catch (err) {
      throw new RemoteSyncError(
        formatRemoteSyncFetchError(err, 'Failed to download data from remote server'),
        502
      );
    }

    assertNotRedirect(exportRes, 'Failed to download data from remote server');
    if (exportRes.headers.get('x-sync-gzip-import') === '1') {
      remoteSupportsGzipImport = true;
    }
    const exportJson = await readJsonSafe(exportRes, REMOTE_SYNC_MAX_EXPORT_BYTES, params.signal);
    if (!exportRes.ok) {
      const msg = extractRemoteError(
        exportJson,
        exportRes.status === 404
          ? 'Remote server does not support User Data Sync yet (update remote server first).'
          : `Remote export failed with HTTP ${exportRes.status}`
      );
      throw new RemoteSyncError(msg, exportRes.status === 401 ? 401 : 502);
    }

    const parsedSnapshot = UserDataExportV1Schema.safeParse(exportJson);
    if (!parsedSnapshot.success) {
      throw new RemoteSyncError(
        'Remote server returned an invalid user data export snapshot.',
        502
      );
    }

    remoteSupportedCategories = new Set(
      parsedSnapshot.data.supportedCategories && parsedSnapshot.data.supportedCategories.length > 0
        ? parsedSnapshot.data.supportedCategories
        : LEGACY_USER_DATA_SYNC_CATEGORIES
    );

    const sourceBookCount = Object.keys(parsedSnapshot.data.books ?? {}).length;
    onProgress?.({
      stage:
        sourceBookCount > 0
          ? `Matching & importing ${sourceBookCount.toLocaleString()} books from ${hostLabel}…`
          : `Importing pulled changes from ${hostLabel}…`,
      percent: isBidirectional ? 22 : 35,
    });

    pullResult = await importUserData(deps, userId, parsedSnapshot.data, {
      mode,
      categories,
      dryRun,
      skipActivityLog: true,
      expectAssetTransfers: true,
      sessionId: params.sessionId,
      actorUsername: params.actorUsername,
      sourceLabel: `${baseUrl} (@${remoteUsername})`,
    });

    let pullAssetOutcome: AssetTransferOutcome | undefined;
    const neededPullAssets =
      (pullResult.neededBookCovers?.length ?? 0) +
      (pullResult.neededAuthorImages?.length ?? 0) +
      (pullResult.neededBookEbooks?.length ?? 0) +
      (pullResult.neededBookEbookAlignments?.length ?? 0);
    if (!dryRun && neededPullAssets > 0) {
      const assetStartPct = isBidirectional ? 32 : 55;
      const assetEndPct = isBidirectional ? 49 : 94;
      onProgress?.({
        stage: `Downloading covers & portraits (0/${neededPullAssets})…`,
        percent: assetStartPct,
        completedItems: 0,
        totalItems: neededPullAssets,
        transferredBytes: 0,
        totalBytes: null,
        transferBytesPerSec: null,
      });
      pullAssetOutcome = await pullRemoteAssets(
        deps,
        fetchImpl,
        baseUrl,
        accessToken,
        pullResult.neededBookCovers ?? [],
        pullResult.neededAuthorImages ?? [],
        params.signal,
        (assetProg) => {
          const frac = assetProg.total > 0 ? assetProg.completed / assetProg.total : 1;
          onProgress?.({
            stage: `Downloading covers & portraits (${assetProg.completed}/${assetProg.total})…`,
            percent: Math.round(assetStartPct + frac * (assetEndPct - assetStartPct)),
            completedItems: assetProg.completed,
            totalItems: assetProg.total,
            transferredBytes: assetProg.transferredBytes,
            totalBytes: null,
            transferBytesPerSec: assetProg.transferBytesPerSec,
          });
        },
        pullResult.neededBookEbooks ?? [],
        pullResult.neededBookEbookAlignments ?? []
      );
      reconcileAssetStats(pullResult, pullAssetOutcome);
    }

    onProgress?.({
      stage: isBidirectional ? 'Pull complete — preparing push…' : 'Finalizing pull…',
      percent: isBidirectional ? 50 : 95,
      transferredBytes: null,
      totalBytes: null,
      transferBytesPerSec: null,
      phaseResult: {
        phase: 'pull',
        remoteUrl: baseUrl,
        remoteUsername,
        result: pullResult,
        assetOutcome: pullAssetOutcome,
      },
    });
  }

  if (direction === 'push' || direction === 'bidirectional') {
    const legacySet = new Set<string>(LEGACY_USER_DATA_SYNC_CATEGORIES);
    const pushCategories = remoteSupportedCategories
      ? categories.filter((c) => remoteSupportedCategories!.has(c))
      : categories;
    const skipPushForUnsupportedPeer =
      Boolean(remoteSupportedCategories) && pushCategories.length === 0;
    if (skipPushForUnsupportedPeer && direction === 'push') {
      throw new RemoteSyncError(
        'Remote server is running an older version that does not support the selected sync categories yet. Update the remote server first.',
        502
      );
    }
    const effectivePushCategories = pushCategories;

    if (!skipPushForUnsupportedPeer) {
      const sendPush = async (
        catsToSend: UserDataSyncCategory[]
      ): Promise<{ res: Response; json: unknown }> => {
        onProgress?.({
          stage: 'Exporting local snapshot…',
          percent: isBidirectional ? 55 : 15,
          transferredBytes: null,
          totalBytes: null,
          transferBytesPerSec: null,
        });
        const localSnapshot = await exportUserData(deps, userId, { categories: catsToSend });
        const rawJson = JSON.stringify({
          snapshot: localSnapshot,
          mode,
          categories: catsToSend,
          dryRun,
          expectAssetTransfers: true,
        });
        const useGzip = remoteSupportsGzipImport && rawJson.length > 1024;
        const headers: Record<string, string> = {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          'Accept-Encoding': 'gzip',
        };
        let bodyPayload: BodyInit = rawJson;
        let payloadBytes = Buffer.byteLength(rawJson);
        if (useGzip) {
          headers['Content-Encoding'] = 'gzip';
          const compressed = Buffer.from(Bun.gzipSync(new TextEncoder().encode(rawJson)));
          payloadBytes = compressed.byteLength;
          bodyPayload = compressed as unknown as BodyInit;
        }
        onProgress?.({
          stage: `Uploading changes to ${hostLabel}…`,
          percent: isBidirectional ? 65 : 40,
          transferredBytes: 0,
          totalBytes: payloadBytes,
          transferBytesPerSec: null,
        });
        let importRes: Response;
        try {
          importRes = await fetchImpl(`${baseUrl}/api/user-data/import`, {
            method: 'POST',
            headers,
            body: bodyPayload,
            redirect: 'error',
            signal: createTimeoutSignal(params.signal, 60_000),
          });
        } catch (err) {
          throw new RemoteSyncError(
            formatRemoteSyncFetchError(err, 'Failed to push data to remote server'),
            502
          );
        }

        assertNotRedirect(importRes, 'Failed to push data to remote server');
        const importJson = await readJsonSafe(
          importRes,
          REMOTE_SYNC_MAX_EXPORT_BYTES,
          params.signal
        );
        return { res: importRes, json: importJson };
      };

      let { res: importRes, json: importJson } = await sendPush(effectivePushCategories);

      // Graceful fallback when one-way pushing new categories to an older remote server
      const hasExtendedCategory = effectivePushCategories.some((c) => !legacySet.has(c));
      if (importRes.status === 400 && !remoteSupportedCategories && hasExtendedCategory) {
        const legacySubset = effectivePushCategories.filter((c) => legacySet.has(c));
        if (legacySubset.length === 0) {
          throw new RemoteSyncError(
            'Remote server is running an older version that does not support the selected sync categories yet. Update the remote server first.',
            502
          );
        }
        ({ res: importRes, json: importJson } = await sendPush(legacySubset));
      }

      if (!importRes.ok) {
        const msg = extractRemoteError(
          importJson,
          importRes.status === 404
            ? 'Remote server does not support User Data Sync yet (update remote server first).'
            : `Remote import failed with HTTP ${importRes.status}`
        );
        throw new RemoteSyncError(msg, importRes.status === 401 ? 401 : 502);
      }

      pushResult = importJson as UserDataImportResult;

      let pushAssetOutcome: AssetTransferOutcome | undefined;
      const neededPushAssets =
        (pushResult.neededBookCovers?.length ?? 0) +
        (pushResult.neededAuthorImages?.length ?? 0) +
        (pushResult.neededBookEbooks?.length ?? 0) +
        (pushResult.neededBookEbookAlignments?.length ?? 0);
      if (!dryRun && neededPushAssets > 0) {
        const assetStartPct = isBidirectional ? 76 : 60;
        const assetEndPct = 95;
        onProgress?.({
          stage: `Uploading covers & portraits (0/${neededPushAssets})…`,
          percent: assetStartPct,
          completedItems: 0,
          totalItems: neededPushAssets,
          transferredBytes: 0,
          totalBytes: null,
          transferBytesPerSec: null,
        });
        pushAssetOutcome = await pushLocalAssets(
          deps,
          fetchImpl,
          baseUrl,
          accessToken,
          pushResult.neededBookCovers ?? [],
          pushResult.neededAuthorImages ?? [],
          params.signal,
          (assetProg) => {
            const frac = assetProg.total > 0 ? assetProg.completed / assetProg.total : 1;
            onProgress?.({
              stage: `Uploading covers & portraits (${assetProg.completed}/${assetProg.total})…`,
              percent: Math.round(assetStartPct + frac * (assetEndPct - assetStartPct)),
              completedItems: assetProg.completed,
              totalItems: assetProg.total,
              transferredBytes: assetProg.transferredBytes,
              totalBytes: null,
              transferBytesPerSec: assetProg.transferBytesPerSec,
            });
          },
          pushResult.neededBookEbooks ?? [],
          pushResult.neededBookEbookAlignments ?? []
        );
        reconcileAssetStats(pushResult, pushAssetOutcome);
      }

      onProgress?.({
        stage: 'Finalizing sync…',
        percent: 96,
        transferredBytes: null,
        totalBytes: null,
        transferBytesPerSec: null,
        phaseResult: {
          phase: 'push',
          remoteUrl: baseUrl,
          remoteUsername,
          result: pushResult,
          assetOutcome: pushAssetOutcome,
        },
      });
    }
  }

  const primaryResult = pullResult ?? pushResult!;
  return {
    direction,
    remoteUrl: baseUrl,
    remoteUser: { username: remoteUsername },
    ...(pullResult ? { pullResult } : {}),
    ...(pushResult ? { pushResult } : {}),
    result: primaryResult,
  };
}
