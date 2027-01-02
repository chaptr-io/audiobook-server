import { existsSync, statSync } from 'node:fs';
import { basename, dirname, extname, resolve } from 'node:path';
import { getAutoMatchSettings, getGoogleBooksApiKey, getInboxConfig } from '../../lib/app-settings';
import { type AudibleRegion, createAudibleRateLimitGate } from '../../lib/audible';
import type { QuickMatchBookInput } from '../../lib/audible-match';
import { createConcurrencyLimiter } from '../../lib/concurrency';
import { generateId } from '../../lib/crypto';
import { probeAudioFileFast } from '../../lib/fast-probe';
import { createAbortError, isAbortError } from '../../lib/ffprobe';
import { type MatchMethod } from '../../lib/match-status';
import { filterTranslatorAuthors } from '../../lib/metadata-utils';
import {
  isRealPathInsideAnyRoot,
  isStrictlyInsideRoot,
  normalizeRelPosix,
} from '../../lib/path-safety';
import {
  readSidecarMetadataAsync,
  resolveSidecarCoverPath,
  resolveSidecarMetadataPath,
  SIDECAR_COVER_EXTENSIONS,
} from '../../lib/sidecar';
import type { BookGroup } from '../scanner';
import { validateInboxPath } from './path-validation';
import { previewInboxItems } from './preview';
import { buildLibraryLookupContext, suggestTargetLibrary } from './routing';
import { loadPersistedInboxScanCache, savePersistedInboxScanCache } from './scan-cache';
import {
  applyQuickMatchToStagedFields,
  buildInitialGroupMetadata,
  runAutoQuickMatchForStagedBook,
} from './staged-metadata';
import {
  AUDIO_EXTENSIONS,
  type InboxDeps,
  type InboxPreviewInput,
  type InboxStagedItem,
  InboxValidationError,
} from './types';

function hasStandaloneTrackCover(
  inboxPath: string,
  trackRelPath: string,
  hasEmbeddedCover: boolean
): boolean {
  if (hasEmbeddedCover) return true;
  for (const imgExt of SIDECAR_COVER_EXTENSIONS) {
    const sidecarCover = resolveSidecarCoverPath(inboxPath, trackRelPath, imgExt);
    if (sidecarCover && existsSync(sidecarCover)) {
      return true;
    }
  }
  return false;
}

export interface InboxSplitProgressUpdate {
  stage: string;
  completed: number;
  total: number;
  currentTitle?: string | null;
  percent: number;
}

/**
 * Splits a multi-file staged Inbox folder item into individual `sourceKind: 'file'`
 * staged items without mutating any files on disk. Each track is probed as its own
 * standalone audiobook, optionally Quick Matched, routed, and previewed.
 */
export async function splitInboxFolderItem(
  deps: InboxDeps,
  options: {
    sourceRelativePath: string;
    trackRelativePaths: string[];
    region?: AudibleRegion;
    autoQuickMatch?: boolean;
    hardcoverToken?: string;
    protectedDirs?: string[];
    signal?: AbortSignal;
    onProgress?: (update: InboxSplitProgressUpdate) => void;
  }
): Promise<InboxStagedItem[]> {
  const { config, db } = deps;
  const fetchFn = deps.fetchFn ?? fetch;
  const inboxConfig = getInboxConfig(db, config);
  const validation = validateInboxPath(db, inboxConfig.inboxPath, options.protectedDirs);
  if (!validation.valid || !validation.normalizedPath) {
    throw new InboxValidationError(validation.error ?? 'Inbox path is not configured', 400);
  }

  const inboxPath = validation.normalizedPath;
  const inboxRoot = resolve(inboxPath);
  const cleanFolderRel = normalizeRelPosix(options.sourceRelativePath);
  if (!cleanFolderRel || cleanFolderRel.split('/')[0]?.toLowerCase() === '.recycle-bin') {
    throw new InboxValidationError('Invalid inbox folder path', 400);
  }
  const folderAbs = resolve(inboxRoot, cleanFolderRel);
  if (
    !isStrictlyInsideRoot(inboxRoot, folderAbs) ||
    !isRealPathInsideAnyRoot([inboxRoot], folderAbs)
  ) {
    throw new InboxValidationError('Source folder resolves outside inbox root', 400);
  }

  const uniqueTrackRels = Array.from(
    new Set(options.trackRelativePaths.map((p) => normalizeRelPosix(p)).filter(Boolean))
  );
  if (uniqueTrackRels.length < 2) {
    throw new InboxValidationError('At least 2 tracks are required to split a folder', 400);
  }

  const validatedTracks: Array<{
    folderId: string;
    folderFullPath: string;
    relPath: string;
    absPath: string;
    filename: string;
    ext: string;
    dirRelPath: string;
    sizeBytes: number;
    mtimeMs: number;
  }> = [];

  for (const trackRel of uniqueTrackRels) {
    if (trackRel !== cleanFolderRel && !trackRel.startsWith(`${cleanFolderRel}/`)) {
      throw new InboxValidationError(
        `Track "${trackRel}" is outside folder "${cleanFolderRel}"`,
        400
      );
    }
    const trackAbs = resolve(inboxRoot, trackRel);
    if (
      !isStrictlyInsideRoot(inboxRoot, trackAbs) ||
      !isRealPathInsideAnyRoot([inboxRoot], trackAbs) ||
      !existsSync(trackAbs)
    ) {
      throw new InboxValidationError(`Source audio file not found: ${trackRel}`, 404);
    }
    const st = statSync(trackAbs);
    if (!st.isFile()) {
      throw new InboxValidationError(`Source path is not a file: ${trackRel}`, 400);
    }
    const filename = basename(trackAbs);
    const ext = extname(filename).toLowerCase();
    if (!AUDIO_EXTENSIONS.has(ext)) {
      throw new InboxValidationError(`Unsupported audio file extension: ${filename}`, 400);
    }
    const dirRel = normalizeRelPosix(dirname(trackRel));
    validatedTracks.push({
      folderId: 'inbox',
      folderFullPath: inboxPath,
      relPath: trackRel,
      absPath: trackAbs,
      filename,
      ext,
      dirRelPath: dirRel === '.' ? '' : dirRel,
      sizeBytes: st.size,
      mtimeMs: st.mtimeMs,
    });
  }

  const region = options.region ?? inboxConfig.audibleRegion;
  const autoQuickMatch = options.autoQuickMatch ?? inboxConfig.autoQuickMatch;
  const excludeTranslators = inboxConfig.excludeTranslators;
  const googleBooksApiKey = getGoogleBooksApiKey(db, config).apiKey ?? undefined;
  const autoMatchSettings = getAutoMatchSettings(db);
  const lookupCtx = buildLibraryLookupContext(db);
  const probeLimiter = createConcurrencyLimiter(config.SCAN_CONCURRENCY);
  const audibleLimiter = createConcurrencyLimiter(4);
  const audibleRateLimitGate = createAudibleRateLimitGate();

  let completedTracks = 0;
  const totalTracks = validatedTracks.length;
  const splitInputs: InboxPreviewInput[] = await Promise.all(
    validatedTracks.map(async (file) => {
      if (options.signal?.aborted) {
        throw createAbortError('Inbox split cancelled');
      }

      const probe = await probeLimiter.run(
        () => probeAudioFileFast(file.absPath, options.signal).catch(() => null),
        options.signal
      );

      const singleGroup: BookGroup = {
        folderId: 'inbox',
        folderFullPath: inboxPath,
        bookRelPath: file.relPath,
        isSingleFile: true,
        files: [file],
        coverSearchDirs: [],
        imagesByDir: new Map(),
      };

      const sidecarPath = resolveSidecarMetadataPath(inboxPath, file.relPath);
      const sidecar = sidecarPath ? await readSidecarMetadataAsync(sidecarPath) : null;
      const localMeta = buildInitialGroupMetadata(singleGroup, probe ? [probe] : [], sidecar);

      const totalDurationSec = probe?.durationSec ?? 0;
      const hasLocalCover = hasStandaloneTrackCover(
        inboxPath,
        file.relPath,
        Boolean(probe?.hasEmbeddedCover)
      );

      let title = localMeta.title;
      let subtitle = localMeta.subtitle;
      let authors = excludeTranslators
        ? filterTranslatorAuthors(localMeta.authors)
        : localMeta.authors;
      let narrators = localMeta.narrators;
      let series = localMeta.series;
      let seriesIndex = localMeta.seriesIndex;
      let publishedYear = localMeta.publishedYear;
      let publishedDate = localMeta.publishedDate;
      let publisher = localMeta.publisher;
      let description = localMeta.description;
      let genres = localMeta.genres;
      let tags = localMeta.tags;
      let language = localMeta.language;
      let asin = localMeta.asin;
      let isbn = localMeta.isbn;
      let explicit = localMeta.explicit;
      let abridged = localMeta.abridged;
      let dramatized = localMeta.dramatized;
      let coverUrl: string | null = null;
      let matchStatus: InboxStagedItem['matchStatus'] = 'unmatched';
      let matchConfidence: number | null = null;
      let matchBreakdown: string | null = null;
      let matchedSource: string | null = localMeta.matchedSource;
      let matchedSourceUrl: string | null = localMeta.matchedSourceUrl;
      let matchedMethod: MatchMethod | null = localMeta.matchedMethod;
      let matchedAt: string | null = localMeta.matchedAt;
      const audioTranscript: string | null = localMeta.audioTranscript;

      if (autoQuickMatch) {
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
          relativePath: file.relPath,
          primaryTrackFilename: file.filename,
          trackFilenames: [file.filename],
        };

        try {
          const quickRes = await audibleLimiter.run(
            () =>
              runAutoQuickMatchForStagedBook({
                input: quickInput,
                region,
                fetchFn,
                signal: options.signal,
                isbn: localMeta.isbn,
                googleBooksApiKey,
                hardcoverToken: options.hardcoverToken,
                autoMatchSettings,
                audibleRateLimitGate,
              }),
            options.signal
          );

          if (quickRes.match) {
            const applied = applyQuickMatchToStagedFields(
              {
                title,
                subtitle,
                authors,
                narrators,
                series,
                seriesIndex,
                publishedYear,
                publishedDate,
                publisher,
                description,
                genres,
                tags,
                language,
                asin,
                isbn,
                explicit,
                abridged,
                dramatized,
                coverUrl,
                matchedSource,
                matchedSourceUrl,
                matchedMethod,
                matchedAt,
                matchStatus,
              },
              quickRes.match,
              quickRes.confidence,
              {
                excludeTranslators,
                hasLocalCover,
                confidentMatchThreshold: autoMatchSettings.confidentMatchThreshold,
              }
            );
            matchConfidence = quickRes.confidence;
            matchBreakdown = quickRes.breakdown;
            title = applied.title;
            subtitle = applied.subtitle;
            authors = applied.authors;
            narrators = applied.narrators;
            series = applied.series;
            seriesIndex = applied.seriesIndex;
            publishedYear = applied.publishedYear;
            publishedDate = applied.publishedDate;
            publisher = applied.publisher;
            description = applied.description;
            genres = applied.genres;
            tags = applied.tags;
            language = applied.language;
            asin = applied.asin;
            isbn = applied.isbn;
            explicit = applied.explicit;
            abridged = applied.abridged;
            dramatized = applied.dramatized;
            coverUrl = applied.coverUrl;
            matchedSource = applied.matchedSource;
            matchedSourceUrl = applied.matchedSourceUrl;
            matchedMethod = applied.matchedMethod;
            matchedAt = applied.matchedAt;
            matchStatus = applied.matchStatus;
          }
        } catch (err) {
          if (isAbortError(err) || options.signal?.aborted) throw err;
          // Non-fatal: keep local metadata if Quick Match fails
        }
      }

      const suggestion = suggestTargetLibrary(
        lookupCtx,
        inboxConfig.defaultLibraryId,
        inboxConfig.routingRules,
        {
          sourcePathForSubfolder: file.relPath,
          title,
          subtitle,
          series,
          authors,
          narrators,
          publisher,
          genres,
          tags,
        }
      );

      completedTracks += 1;
      options.onProgress?.({
        stage: autoQuickMatch ? 'Probing & matching tracks' : 'Probing tracks',
        completed: completedTracks,
        total: totalTracks,
        currentTitle: title,
        percent: Math.min(95, Math.round((completedTracks / Math.max(1, totalTracks)) * 95)),
      });

      return {
        id: generateId(),
        sourceRelativePath: file.relPath,
        sourceKind: 'file',
        selected: false,
        title,
        subtitle,
        authors,
        narrators,
        series,
        seriesIndex,
        publishedYear,
        publishedDate,
        publisher,
        description,
        genres,
        tags,
        language,
        asin,
        isbn,
        explicit,
        abridged,
        dramatized,
        durationSec: totalDurationSec,
        sizeBytes: file.sizeBytes,
        hasLocalCover,
        coverUrl,
        matchStatus,
        matchConfidence,
        matchBreakdown,
        matchedSource,
        matchedSourceUrl,
        matchedMethod,
        matchedAt,
        audioTranscript,
        suggestedLibraryId: suggestion.libraryId,
        suggestedFolderId: suggestion.folderId,
        suggestionReason: suggestion.reason,
        suggestionMatchType: suggestion.matchType,
        targetLibraryId: suggestion.libraryId,
        targetFolderId: suggestion.folderId,
        manualTargetRelativePath: null,
        folderAnomaly: null,
        embeddedMetadata: {
          title: localMeta.title,
          subtitle: localMeta.subtitle,
          authors: localMeta.authors,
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
          hasSidecar: Boolean(sidecar),
        },
        tracks: [
          {
            filename: file.filename,
            sourceRelativePath: file.relPath,
            title: probe?.title ?? basename(file.filename, file.ext),
            discNumber: probe?.discNumber ?? null,
            trackNumber: probe?.trackNumber ?? null,
            durationSec: totalDurationSec,
            sizeBytes: file.sizeBytes,
          },
        ],
      };
    })
  );

  // Update persisted scan cache if the collapsed folder item was present so page reloads
  // and incremental rescans preserve the split items and full-list duplicate/conflict checks.
  const cached = loadPersistedInboxScanCache(db);
  if (cached && cached.inboxPath === inboxPath) {
    const idx = cached.items.findIndex(
      (it) => normalizeRelPosix(it.sourceRelativePath) === cleanFolderRel
    );
    if (idx !== -1) {
      const mergedInputs: InboxPreviewInput[] = [
        ...(cached.items.slice(0, idx) as InboxPreviewInput[]),
        ...splitInputs,
        ...(cached.items.slice(idx + 1) as InboxPreviewInput[]),
      ];
      const fullPreviewed = previewInboxItems(deps, mergedInputs);
      const splitIdSet = new Set(splitInputs.map((s) => s.id));
      const previewedSplit = fullPreviewed.filter((it) => splitIdSet.has(it.id));

      const nextFingerprints = { ...cached.fingerprints };
      const folderFingerprint = nextFingerprints[cleanFolderRel] ?? '';
      delete nextFingerprints[cleanFolderRel];

      const nextSplitFolders = {
        ...cached.splitFolders,
        [cleanFolderRel]: {
          trackRelPaths: previewedSplit.map((it) => normalizeRelPosix(it.sourceRelativePath)),
          fingerprint: folderFingerprint,
        },
      };

      savePersistedInboxScanCache(db, {
        ...cached,
        items: fullPreviewed,
        fingerprints: nextFingerprints,
        splitFolders: nextSplitFolders,
      });

      return previewedSplit;
    }
  }

  return previewInboxItems(deps, splitInputs);
}
