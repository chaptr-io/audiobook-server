import { statSync } from 'node:fs';
import { basename } from 'node:path';
import {
  getAudioIdentifyResolvedConfig,
  getAutoMatchSettings,
  getGoogleBooksApiKey,
  getInboxConfig,
} from '../../lib/app-settings';
import { type AudibleRegion, createAudibleRateLimitGate } from '../../lib/audible';
import type { QuickMatchBookInput } from '../../lib/audible-match';
import { createConcurrencyLimiter } from '../../lib/concurrency';
import { generateId } from '../../lib/crypto';
import { extractEbookMetadataFromFileAsync as extractEpubMetadataFromFileAsync } from '../../lib/ebook-metadata';
import { probeAudioFileFast } from '../../lib/fast-probe';
import {
  createAbortError,
  isAbortError,
  isAudioOnlyMedia,
  type ProbeResult,
} from '../../lib/ffprobe';
import { detectMultiBookFolderAnomaly } from '../../lib/multi-book-detector';
import { filterTranslatorAuthors } from '../../lib/metadata-utils';
import { compareTracks, naturalCompare } from '../../lib/natural-sort';
import { normalizeRelPosix } from '../../lib/path-safety';
import { isStandaloneBookFileRelativePath } from '../../lib/series-folder';
import { loadCanonicalEntityCache } from '../relations';
import { type BookGroup, groupFilesIntoBooks, walkAudioFiles } from '../scanner';
import { getGroupEpubPaths } from '../scanner/metadata-resolver';
import { createAudioFallbackState, runAudioIntroFallback } from './audio-fallback';
import { validateInboxPathAsync } from './path-validation';
import { buildPreviewLibrarySnapshot, previewInboxItems } from './preview';
import { buildLibraryLookupContext, suggestTargetLibrary } from './routing';
import {
  computeBookGroupFingerprintAsync,
  type InboxSplitFolderEntry,
  loadPersistedInboxScanCache,
  savePersistedInboxScanCache,
  setInboxListingCache,
} from './scan-cache';
import {
  applyQuickMatchToStagedFields,
  buildInitialGroupMetadata,
  canonicalizeInboxBatchEntities,
  groupHasLocalCover,
  readInboxGroupSidecar,
  runAutoQuickMatchForStagedBook,
  type StagedBookMetadataFields,
} from './staged-metadata';
import {
  AUDIO_EXTENSIONS,
  type InboxDeps,
  type InboxPreviewInput,
  type InboxScanProgressUpdate,
  type InboxStagedItem,
  InboxValidationError,
} from './types';

// Compatibility re-exports for sibling modules and tests
export { validateInboxPath, validateInboxPathAsync } from './path-validation';
export {
  type InboxSplitFolderEntry,
  invalidateInboxListingCache,
  listInboxBookRelativePaths,
  loadPersistedInboxScanCache,
  updatePersistedInboxScanItems,
} from './scan-cache';
export {
  buildInitialGroupMetadata,
  canonicalizeInboxBatchEntities,
  resolveAutoMatchCoverUrl,
  runAutoQuickMatchForStagedBook,
} from './staged-metadata';

export async function scanInbox(
  deps: InboxDeps,
  options: {
    region?: AudibleRegion;
    autoQuickMatch?: boolean;
    force?: boolean;
    skipMatched?: boolean;
    hardcoverToken?: string;
    signal?: AbortSignal;
    onProgress?: (update: InboxScanProgressUpdate) => void;
    onPartialResult?: (result: {
      scannedAt: string;
      inboxPath: string;
      items: InboxStagedItem[];
    }) => void;
  } = {}
): Promise<{
  scannedAt: string;
  inboxPath: string;
  items: InboxStagedItem[];
  splitFolders?: Record<string, InboxSplitFolderEntry>;
}> {
  const { config, db } = deps;
  const fetchFn = deps.fetchFn ?? fetch;
  const onProgress = options.onProgress;
  const onPartialResult = options.onPartialResult;
  const inboxConfig = getInboxConfig(db, config);
  const validation = await validateInboxPathAsync(
    db,
    inboxConfig.inboxPath,
    [config.DATA_DIR, config.coversDir, config.backupsDir],
    { signal: options.signal }
  );
  if (!validation.valid || !validation.normalizedPath) {
    throw new InboxValidationError(validation.error ?? 'Inbox path is not configured', 400);
  }

  const inboxPath = validation.normalizedPath;
  const region = options.region ?? inboxConfig.audibleRegion;
  const autoQuickMatch = options.autoQuickMatch ?? inboxConfig.autoQuickMatch;
  const excludeTranslators = inboxConfig.excludeTranslators;
  const force = options.force ?? false;
  const skipMatched = options.skipMatched ?? false;
  const googleBooksApiKey = getGoogleBooksApiKey(db, config).apiKey ?? undefined;
  const hardcoverToken = options.hardcoverToken;
  const autoMatchSettings = getAutoMatchSettings(db);
  const audioIdentifyConfig = getAudioIdentifyResolvedConfig(db, config);
  const audioIdentifyLimiter = createConcurrencyLimiter(2);
  const audioFallbackState = createAudioFallbackState();

  const persistedCache = !force || skipMatched ? loadPersistedInboxScanCache(db) : null;
  const sameInboxCache = persistedCache !== null && persistedCache.inboxPath === inboxPath;
  const canReuseCache =
    !force &&
    sameInboxCache &&
    persistedCache.region === region &&
    persistedCache.autoQuickMatch === autoQuickMatch &&
    persistedCache.excludeTranslators === excludeTranslators;
  const canReuseMatchedCache = skipMatched && sameInboxCache;
  const cachedItemsByPath = new Map<string, InboxStagedItem>();
  if (canReuseCache || canReuseMatchedCache) {
    for (const item of persistedCache.items) {
      cachedItemsByPath.set(normalizeRelPosix(item.sourceRelativePath), item);
    }
  }

  onProgress?.({
    stage: 'Discovering inbox files',
    totalBooks: 0,
    completedBooks: 0,
    currentTitle: null,
    percent: 5,
  });

  const walk = await walkAudioFiles(
    inboxPath,
    'inbox',
    inboxPath,
    options.signal,
    config.SCAN_CONCURRENCY,
    undefined,
    AUDIO_EXTENSIONS
  );

  const groups = groupFilesIntoBooks(
    walk.audioFiles,
    'inbox',
    inboxPath,
    walk.imagesByDir,
    walk.metadataDirs,
    walk.sidecarPathByLower,
    walk.cueFilesByDir,
    walk.epubsByDir,
    { separateEbooks: true }
  );

  setInboxListingCache(inboxPath, {
    inboxPath,
    configured: true,
    valid: true,
    bookPaths: groups.map((g) => normalizeRelPosix(g.bookRelPath)),
  });

  const nextFingerprints: Record<string, string> = {};
  const previewSnapshot = buildPreviewLibrarySnapshot(db);
  const lookupCtx = buildLibraryLookupContext(db, {
    allLibraries: previewSnapshot.allLibraries,
    foldersByLibraryId: previewSnapshot.foldersByLibId,
    relMap: previewSnapshot.relMap,
  });
  const probeLimiter = createConcurrencyLimiter(config.SCAN_CONCURRENCY);
  const audibleLimiter = createConcurrencyLimiter(4);
  const audibleRateLimitGate = createAudibleRateLimitGate();
  const partialInputsByPath = new Map<string, InboxPreviewInput>();
  let lastPartialEmitMs = 0;
  const canonicalEntityCache = loadCanonicalEntityCache(db);

  const emitPartialSnapshot = (forceEmit = false) => {
    if (!onPartialResult || partialInputsByPath.size === 0) return;
    const now = Date.now();
    if (!forceEmit && now - lastPartialEmitMs < 600) return;
    lastPartialEmitMs = now;
    const sorted = Array.from(partialInputsByPath.values()).sort((a, b) =>
      naturalCompare(a.sourceRelativePath, b.sourceRelativePath)
    );
    const canonicalizedPartial = canonicalizeInboxBatchEntities(db, sorted, canonicalEntityCache);
    const previewedPartial = previewInboxItems(deps, canonicalizedPartial, {
      snapshot: previewSnapshot,
      skipDiskConflictCheck: true,
    });
    onPartialResult({
      scannedAt: new Date().toISOString(),
      inboxPath,
      items: previewedPartial,
    });
  };

  const reusedItems: InboxPreviewInput[] = [];
  const groupsToScan: Array<{ group: BookGroup; relPath: string }> = [];
  const nextSplitFolders: Record<string, InboxSplitFolderEntry> = {};

  const fingerprintsList = await Promise.all(
    groups.map((group) =>
      probeLimiter.run(() => computeBookGroupFingerprintAsync(group, inboxPath), options.signal)
    )
  );

  for (let gi = 0; gi < groups.length; gi++) {
    const group = groups[gi]!;
    const relPath = normalizeRelPosix(group.bookRelPath);
    const fingerprint = fingerprintsList[gi]!;
    nextFingerprints[relPath] = fingerprint;

    const cachedSplit = persistedCache?.splitFolders?.[relPath];
    if ((canReuseCache || canReuseMatchedCache) && persistedCache && cachedSplit) {
      if (cachedSplit.fingerprint === fingerprint) {
        const splitItems = cachedSplit.trackRelPaths
          .map((tp) => cachedItemsByPath.get(normalizeRelPosix(tp)))
          .filter((it): it is InboxStagedItem => it !== undefined);
        const allFound =
          splitItems.length === cachedSplit.trackRelPaths.length && splitItems.length > 0;
        const allMatched = splitItems.every(
          (it) => it.matchStatus === 'matched' || it.matchStatus === 'manual'
        );
        if (allFound && (canReuseCache || (canReuseMatchedCache && allMatched))) {
          for (const si of splitItems) {
            reusedItems.push(si);
            partialInputsByPath.set(normalizeRelPosix(si.sourceRelativePath), si);
          }
          nextSplitFolders[relPath] = cachedSplit;
          continue;
        }
      }
    }

    if (
      (canReuseCache || canReuseMatchedCache) &&
      persistedCache &&
      persistedCache.fingerprints[relPath] === fingerprint
    ) {
      const cachedItem = cachedItemsByPath.get(relPath);
      const isAlreadyMatched =
        cachedItem?.matchStatus === 'matched' || cachedItem?.matchStatus === 'manual';
      if (cachedItem && (canReuseCache || (canReuseMatchedCache && isAlreadyMatched))) {
        reusedItems.push(cachedItem);
        partialInputsByPath.set(relPath, cachedItem);
        continue;
      }
    }

    groupsToScan.push({ group, relPath });
  }

  if (reusedItems.length > 0 && onPartialResult) {
    emitPartialSnapshot(true);
  }

  const workTotal = groupsToScan.length;
  const skippedSuffix = reusedItems.length > 0 ? ` (${reusedItems.length} skipped)` : '';

  if (workTotal === 0) {
    onProgress?.({
      stage: 'Computing destinations',
      totalBooks: groups.length,
      completedBooks: groups.length,
      currentTitle: null,
      percent: 95,
    });
  } else {
    onProgress?.({
      stage: `Probing audio files${skippedSuffix}`,
      totalBooks: workTotal,
      completedBooks: 0,
      currentTitle: null,
      percent: 10,
    });
  }

  let probedCount = 0;
  let matchedCount = 0;
  const activeQuickMatchById = new Map<string, { title: string; detail: string }>();
  const getPrimaryActiveQuickMatch = (): { title: string | null; detail: string | null } => {
    const firstEntry = activeQuickMatchById.values().next().value as
      | { title: string; detail: string }
      | undefined;
    if (!firstEntry) return { title: null, detail: null };
    const { title: activeTitle, detail: statusDetail } = firstEntry;
    const activeCount = activeQuickMatchById.size;
    const detail = activeCount > 1 ? `${statusDetail} (${activeCount} active)` : statusDetail;
    return { title: activeTitle, detail };
  };

  const rawScannedInputs: Array<InboxPreviewInput | null> = await Promise.all(
    groupsToScan.map(async ({ group, relPath }) => {
      if (options.signal?.aborted) {
        throw createAbortError('Inbox scan cancelled');
      }

      const rawProbedFiles = await Promise.all(
        group.files.map(async (file) => {
          const probe = await probeLimiter.run(
            () => probeAudioFileFast(file.absPath, options.signal).catch(() => null),
            options.signal
          );
          return { file, probe };
        })
      );

      const probedFiles = rawProbedFiles.filter(
        ({ file, probe }) => file.ext !== '.mp4' || (probe !== null && isAudioOnlyMedia(probe))
      );

      const groupEpubs = getGroupEpubPaths(group);
      const primaryEpubPath = groupEpubs[0] ?? null;
      const isEbookOnly = probedFiles.length === 0 && primaryEpubPath !== null;

      if (probedFiles.length === 0 && !isEbookOnly) {
        probedCount += 1;
        return null;
      }

      const epubMeta =
        isEbookOnly && primaryEpubPath
          ? await extractEpubMetadataFromFileAsync(primaryEpubPath)
          : null;
      let primaryEpubInfo: InboxPreviewInput['ebook'] = null;
      if (primaryEpubPath) {
        let epubSize = 0;
        try {
          epubSize = statSync(primaryEpubPath).size;
        } catch {
          epubSize = 0;
        }
        const epubRel = normalizeRelPosix(
          primaryEpubPath.startsWith(inboxPath)
            ? primaryEpubPath.slice(inboxPath.length).replace(/^[/\\]+/, '')
            : basename(primaryEpubPath)
        );
        primaryEpubInfo = {
          filename: basename(primaryEpubPath),
          sourceRelativePath: epubRel,
          targetFilename: basename(primaryEpubPath),
          sizeBytes: epubSize,
        };
      }

      probedFiles.sort((a, b) =>
        compareTracks(
          {
            discNumber: a.probe?.discNumber ?? null,
            trackNumber: a.probe?.trackNumber ?? null,
            relativePath: a.file.relPath,
          },
          {
            discNumber: b.probe?.discNumber ?? null,
            trackNumber: b.probe?.trackNumber ?? null,
            relativePath: b.file.relPath,
          }
        )
      );

      const probes = probedFiles.map((p) => p.probe).filter((p): p is ProbeResult => p !== null);
      const sidecar = await readInboxGroupSidecar(group, inboxPath);
      const localMeta = buildInitialGroupMetadata(group, probes, sidecar, epubMeta);

      probedCount += 1;
      if (autoQuickMatch) {
        if (matchedCount === 0) {
          if (probedCount === workTotal) {
            const active = getPrimaryActiveQuickMatch();
            onProgress?.({
              stage: `Quick Matching${skippedSuffix}`,
              totalBooks: workTotal,
              completedBooks: 0,
              currentTitle: active.title ?? localMeta.title,
              detail: active.detail,
              percent: 55,
            });
          } else {
            onProgress?.({
              stage: `Probing audio files${skippedSuffix}`,
              totalBooks: workTotal,
              completedBooks: probedCount,
              currentTitle: localMeta.title,
              detail: null,
              percent: Math.min(54, 10 + Math.round((probedCount / workTotal) * 44)),
            });
          }
        }
      } else {
        onProgress?.({
          stage: `Probing audio files${skippedSuffix}`,
          totalBooks: workTotal,
          completedBooks: probedCount,
          currentTitle: localMeta.title,
          percent: 10 + Math.round((probedCount / workTotal) * 80),
        });
      }

      const mediaKind: 'audiobook' | 'ebook' = isEbookOnly ? 'ebook' : 'audiobook';
      const sourceKind: 'folder' | 'file' = isStandaloneBookFileRelativePath(group.bookRelPath)
        ? 'file'
        : 'folder';

      const totalDurationSec = probedFiles.reduce((sum, p) => sum + (p.probe?.durationSec ?? 0), 0);
      const totalSizeBytes =
        probedFiles.reduce((sum, p) => sum + p.file.sizeBytes, 0) +
        (primaryEpubInfo?.sizeBytes ?? 0);
      const hasLocalCover =
        groupHasLocalCover(group, probes, inboxPath) || Boolean(epubMeta?.coverZipPath);

      const initialAuthors = excludeTranslators
        ? filterTranslatorAuthors(localMeta.authors)
        : localMeta.authors;
      const embeddedMetadata = {
        title: localMeta.title,
        subtitle: localMeta.subtitle,
        authors: [...initialAuthors],
        narrators: [...localMeta.narrators],
        series: localMeta.series,
        seriesIndex: localMeta.seriesIndex,
        publishedYear: localMeta.publishedYear,
        publishedDate: localMeta.publishedDate,
        publisher: localMeta.publisher,
        description: localMeta.description,
        genres: [...localMeta.genres],
        tags: [...localMeta.tags],
        language: localMeta.language,
        asin: localMeta.asin,
        isbn: localMeta.isbn,
        explicit: localMeta.explicit,
        abridged: localMeta.abridged,
        dramatized: localMeta.dramatized,
        hasSidecar: Boolean(sidecar),
      };
      const hasSidecarMatch = Boolean(
        localMeta.matchedSource || localMeta.matchedMethod || localMeta.matchedAt
      );
      const skipSidecarMatchedQuickMatch = skipMatched && hasSidecarMatch;

      let fields: StagedBookMetadataFields = {
        title: localMeta.title,
        subtitle: localMeta.subtitle,
        authors: initialAuthors,
        narrators: localMeta.narrators,
        series: localMeta.series,
        seriesIndex: localMeta.seriesIndex,
        publishedYear: localMeta.publishedYear,
        publishedDate: localMeta.publishedDate,
        publisher: localMeta.publisher,
        description: localMeta.description,
        genres: localMeta.genres,
        tags: localMeta.tags,
        language: localMeta.language,
        asin: localMeta.asin,
        isbn: localMeta.isbn,
        explicit: localMeta.explicit,
        abridged: localMeta.abridged,
        dramatized: localMeta.dramatized,
        coverUrl: null,
        matchedSource: localMeta.matchedSource,
        matchedSourceUrl: localMeta.matchedSourceUrl,
        matchedMethod: localMeta.matchedMethod,
        matchedAt: localMeta.matchedAt,
        matchStatus: skipSidecarMatchedQuickMatch
          ? localMeta.matchedMethod === 'manual'
            ? 'manual'
            : 'matched'
          : 'unmatched',
      };
      let matchConfidence: number | null = null;
      let matchBreakdown: string | null = null;
      let audioTranscript: string | null = localMeta.audioTranscript;

      const itemId = generateId();
      const tracks = probedFiles.map(({ file, probe }) => ({
        filename: file.filename,
        sourceRelativePath: normalizeRelPosix(file.relPath),
        title: probe?.title ?? basename(file.filename, file.ext),
        discNumber: probe?.discNumber ?? null,
        trackNumber: probe?.trackNumber ?? null,
        durationSec: probe?.durationSec ?? 0,
        sizeBytes: file.sizeBytes,
      }));

      const folderAnomaly =
        sourceKind === 'folder'
          ? detectMultiBookFolderAnomaly(
              probedFiles.map(({ file, probe }) => ({
                filename: file.filename,
                durationSec: probe?.durationSec ?? 0,
                title: probe?.title ?? null,
                album: probe?.album ?? null,
                chapters: probe?.chapters ?? null,
              }))
            )
          : null;

      const buildPreviewInput = (): InboxPreviewInput => {
        const suggestion = suggestTargetLibrary(
          lookupCtx,
          inboxConfig.defaultLibraryId,
          inboxConfig.routingRules,
          {
            sourcePathForSubfolder: probedFiles[0]?.file.relPath ?? group.bookRelPath,
            title: fields.title,
            subtitle: fields.subtitle,
            series: fields.series,
            authors: fields.authors,
            narrators: fields.narrators,
            publisher: fields.publisher,
            genres: fields.genres,
            tags: fields.tags,
          }
        );

        return {
          id: itemId,
          sourceRelativePath: relPath,
          sourceKind,
          mediaKind,
          ebook: primaryEpubInfo,
          selected: false,
          ...fields,
          durationSec: totalDurationSec,
          sizeBytes: totalSizeBytes,
          hasLocalCover,
          matchConfidence,
          matchBreakdown,
          audioTranscript,
          suggestedLibraryId: suggestion.libraryId,
          suggestedFolderId: suggestion.folderId,
          suggestionReason: suggestion.reason,
          suggestionMatchType: suggestion.matchType,
          targetLibraryId: suggestion.libraryId,
          targetFolderId: suggestion.folderId,
          manualTargetRelativePath: null,
          folderAnomaly,
          embeddedMetadata,
          tracks,
        };
      };

      if (onPartialResult) {
        partialInputsByPath.set(relPath, buildPreviewInput());
        emitPartialSnapshot(probedCount === workTotal);
      }

      if (autoQuickMatch && skipSidecarMatchedQuickMatch) {
        matchedCount += 1;
        const active = getPrimaryActiveQuickMatch();
        onProgress?.({
          stage: `Quick Matching${skippedSuffix}`,
          totalBooks: workTotal,
          completedBooks: matchedCount,
          currentTitle: active.title ?? fields.title,
          detail: active.detail,
          percent: 55 + Math.round((matchedCount / workTotal) * 35),
        });
      } else if (autoQuickMatch) {
        const quickInput: QuickMatchBookInput = {
          title: localMeta.title,
          subtitle: localMeta.subtitle,
          author: localMeta.authors.join(', ') || null,
          authors: localMeta.authors,
          narrator: localMeta.narrators.join(', ') || null,
          narrators: localMeta.narrators,
          language: localMeta.language,
          series: localMeta.series,
          seriesIndex: localMeta.seriesIndex,
          seriesList: localMeta.series
            ? [{ name: localMeta.series, sequence: localMeta.seriesIndex }]
            : [],
          publishedYear: localMeta.publishedYear,
          durationSec: totalDurationSec > 0 ? totalDurationSec : null,
          asin: localMeta.asin,
          relativePath: group.bookRelPath,
          primaryTrackFilename: probedFiles[0]?.file.filename ?? null,
          trackFilenames: probedFiles.map((p) => p.file.filename),
        };

        const emitQuickMatchProgress = (stageOverride?: string, fallbackTitle?: string) => {
          if (probedCount < workTotal && matchedCount === 0 && !stageOverride) return;
          const active = getPrimaryActiveQuickMatch();
          onProgress?.({
            stage: stageOverride ?? `Quick Matching${skippedSuffix}`,
            totalBooks: workTotal,
            completedBooks: matchedCount,
            currentTitle: active.title ?? fallbackTitle ?? localMeta.title,
            detail: active.detail,
            percent: 55 + Math.round((matchedCount / workTotal) * 35),
          });
        };

        const quickRes = await audibleLimiter.run(async () => {
          activeQuickMatchById.set(relPath, {
            title: localMeta.title,
            detail: `Searching Audible (${region.toUpperCase()})`,
          });
          emitQuickMatchProgress();

          let res: Awaited<ReturnType<typeof runAutoQuickMatchForStagedBook>> | null = null;
          try {
            res = await runAutoQuickMatchForStagedBook({
              input: quickInput,
              region,
              fetchFn,
              signal: options.signal,
              isbn: localMeta.isbn,
              mediaType: mediaKind,
              googleBooksApiKey,
              hardcoverToken,
              autoMatchSettings,
              audibleRateLimitGate,
              onStatus: (statusDetail) => {
                activeQuickMatchById.set(relPath, {
                  title: localMeta.title,
                  detail: statusDetail,
                });
                emitQuickMatchProgress();
              },
              onAudibleRateLimitWait: ({ waitMs }) => {
                const waitSec = Math.max(1, Math.ceil(waitMs / 1000));
                activeQuickMatchById.set(relPath, {
                  title: localMeta.title,
                  detail: `Rate limited by Audible — waiting ${waitSec}s…`,
                });
                emitQuickMatchProgress(`Rate limited by Audible — waiting ${waitSec}s…`);
              },
            });
          } catch (err) {
            if (isAbortError(err) || options.signal?.aborted) {
              throw err;
            }
          } finally {
            activeQuickMatchById.delete(relPath);
          }

          matchedCount += 1;
          emitQuickMatchProgress(undefined, res?.match?.title || fields.title);
          return res;
        }, options.signal);

        if (quickRes) {
          matchConfidence = quickRes.confidence;
          matchBreakdown = quickRes.breakdown;
          if (quickRes.match) {
            fields = applyQuickMatchToStagedFields(fields, quickRes.match, quickRes.confidence, {
              excludeTranslators,
              hasLocalCover,
              confidentMatchThreshold: autoMatchSettings.confidentMatchThreshold,
            });
          }
        }

        const fallbackResult = await runAudioIntroFallback({
          db,
          state: audioFallbackState,
          audioIdentifyConfig,
          audioIdentifyLimiter,
          audibleLimiter,
          audibleRateLimitGate,
          autoMatchSettings,
          region,
          excludeTranslators,
          hasLocalCover,
          fetchFn,
          signal: options.signal,
          googleBooksApiKey,
          hardcoverToken,
          trackPaths: probedFiles.map((p) => p.file.absPath),
          totalDurationSec,
          quickInput,
          localMeta,
          fields,
          audioTranscript,
          matchConfidence,
          matchBreakdown,
          onStatusStart: () => {
            activeQuickMatchById.set(relPath, {
              title: localMeta.title,
              detail: 'Transcribing audio intro…',
            });
            emitQuickMatchProgress();
          },
          onStatusEnd: () => {
            activeQuickMatchById.delete(relPath);
          },
        });
        fields = fallbackResult.fields;
        audioTranscript = fallbackResult.audioTranscript;
        matchConfidence = fallbackResult.matchConfidence;
        matchBreakdown = fallbackResult.matchBreakdown;
      }

      const finalInput = buildPreviewInput();
      if (onPartialResult) {
        partialInputsByPath.set(relPath, finalInput);
        emitPartialSnapshot();
      }
      return finalInput;
    })
  );

  const stagedInputs: InboxPreviewInput[] = [
    ...reusedItems,
    ...rawScannedInputs.filter((item): item is InboxPreviewInput => item !== null),
  ];

  stagedInputs.sort((a, b) => naturalCompare(a.sourceRelativePath, b.sourceRelativePath));

  if (groups.length > 0) {
    onProgress?.({
      stage: 'Computing destinations',
      totalBooks: groups.length,
      completedBooks: groups.length,
      currentTitle: null,
      detail: null,
      percent: 95,
    });
  }

  const canonicalizedInputs = canonicalizeInboxBatchEntities(
    db,
    stagedInputs,
    canonicalEntityCache
  );
  const previewed = previewInboxItems(deps, canonicalizedInputs, { snapshot: previewSnapshot });
  const scannedAt = new Date().toISOString();

  savePersistedInboxScanCache(db, {
    version: 1,
    scannedAt,
    inboxPath,
    region,
    autoQuickMatch,
    excludeTranslators,
    items: previewed,
    fingerprints: nextFingerprints,
    ...(Object.keys(nextSplitFolders).length > 0 ? { splitFolders: nextSplitFolders } : {}),
  });

  return {
    scannedAt,
    inboxPath,
    items: previewed,
    ...(Object.keys(nextSplitFolders).length > 0 ? { splitFolders: nextSplitFolders } : {}),
  };
}
