import type { ApiRequestBody, ApiResponse } from '../../lib/api/typed-client';
import type { components } from '../api.generated';
import type { BookSummary, ScanPhase } from './library';

export type ScanChangedBook = components['schemas']['ScanChangedBook'];

// SSE-only live scan progress payloads
export type ScanActiveBookStage = 'probing' | 'chapters' | 'cover' | 'metadata' | 'saving';

export interface ScanActiveBook {
  path: string;
  stage: ScanActiveBookStage;
  completedTracks: number;
  totalTracks: number;
  startedAt: string;
}

export interface ScanRecentBook {
  title: string;
  path: string;
  trackCount: number;
  durationMs: number;
  action: 'added' | 'updated' | 'unchanged';
}

export interface ScanProgress {
  runId: string;
  libraryId: string | null;
  libraryName: string | null;
  phase: ScanPhase;
  force?: boolean;
  processedBooks: number;
  totalBooks: number;
  booksAdded: number;
  booksUpdated: number;
  booksMissing: number;
  tracksScanned: number;
  tracksSkipped: number;
  tracksMoved: number;
  totalTracks?: number;
  discoveredFiles?: number;
  discoveredDirs?: number;
  currentDir?: string | null;
  concurrency?: number;
  activeBooks?: ScanActiveBook[];
  recentBooks?: ScanRecentBook[];
  currentBookTitle: string | null;
  percent: number;
  startedAt: string;
  scanningStartedAt?: string | null;
  finishedAt: string | null;
  error: string | null;
  changedBooks?: ScanChangedBook[];
  changedBooksTruncated?: boolean;
}

export interface ScanBooksEvent {
  runId: string;
  libraryId: string;
  books: BookSummary[];
  coverRefreshedIds: string[];
  booksAddedDelta: number;
  booksUpdatedDelta: number;
}

export type EmbedJob = components['schemas']['EmbedJob'];
export type UpdateBookMetadataInput = ApiRequestBody<'/api/books/{id}', 'patch'>;
export type MetadataSnapshot = components['schemas']['MetadataSnapshot'];
export type CoverImageInfo = components['schemas']['CoverImageInfo'];
export type MetadataSourcesResponse = components['schemas']['MetadataSourcesResponse'];
export type QuickMatchProvider = components['schemas']['QuickMatchProvider'];
export type AudibleBookMatch = components['schemas']['AudibleBookMatch'];
export type AudibleRegion = AudibleBookMatch['region'];
export type AudibleMatchConfidence = components['schemas']['AudibleMatchConfidence'];
export type SuggestedAudibleQuery = components['schemas']['SuggestedAudibleQuery'];
export type ProviderSearchRequest = components['schemas']['ProviderSearchRequest'];
export type AudibleSearchInfo = components['schemas']['AudibleSearchInfo'];
export type ApplyAudibleMatchInput = ApiRequestBody<'/api/books/{id}/audible/apply', 'post'>;
export type BatchJob = components['schemas']['BatchJob'];
export type BatchJobKind = BatchJob['kind'];
export type OrganizeBookPlanItem = components['schemas']['OrganizeBookPlanItem'];
export type OrganizeConflictBookRef = NonNullable<OrganizeBookPlanItem['conflictBook']>;
export type OrganizePlan = components['schemas']['OrganizePlan'];
export type OrganizeRequestInput = ApiRequestBody<'/api/organize/preview', 'post'>;
export type BatchJobItemDetail = components['schemas']['BatchJobItemDetail'];
export type BatchJobItemResult = components['schemas']['BatchJobItemResult'];
export type BatchConvertTelemetry = components['schemas']['BatchConvertTelemetry'];

export type BatchMetadataFieldsInput = ApiRequestBody<
  '/api/books/batch/metadata',
  'patch'
>['fields'];
export type BatchListMode = NonNullable<BatchMetadataFieldsInput['authors']>['mode'];
export type BatchDeleteMode = 'recycle_bin' | 'permanent' | 'db_only';

export type RecycleBinListResponse = ApiResponse<'/api/admin/recycle-bin', 'get'>;
export type RecycledBookItem = RecycleBinListResponse['items'][number];
export type RecycleBinSource = RecycledBookItem['source'];

export type ListeningSessionItem = components['schemas']['ListeningSessionItem'];
export type UserStatsResponse = components['schemas']['UserStatsResponse'];
export type StatsRange = UserStatsResponse['range'];
export type TrendGranularity = UserStatsResponse['trendGranularity'];
export type DailyListeningPoint = UserStatsResponse['trendPoints'][number];
export type HeatmapDay = UserStatsResponse['heatmapDays'][number];
export type WeekdayListeningBucket = NonNullable<UserStatsResponse['weekdayBreakdown']>[number];
export type StatsInsightsResponse = components['schemas']['StatsInsightsResponse'];
export type LeaderboardItem = StatsInsightsResponse['topAuthors'][number];
export type HourlyListeningBucket = StatsInsightsResponse['hourlyBreakdown'][number];
export type LibraryStatsResponse = components['schemas']['LibraryStatsResponse'];
export type PersonalYearInReview = components['schemas']['PersonalYearInReview'];
export type RankedStatItem = PersonalYearInReview['topAuthors'][number];
export type MonthlyListeningItem = PersonalYearInReview['monthlyBreakdown'][number];
export type ServerYearInReview = components['schemas']['ServerYearInReview'];
export type LibraryCountItem = ServerYearInReview['topAuthors'][number];

export type QuickMatchOverwriteField = NonNullable<
  ApiRequestBody<'/api/books/batch/quick-match', 'post'>['overwriteFieldList']
>[number];

export type AndroidApkInfo = components['schemas']['AndroidApkInfo'];
export type InboxRoutingRule = components['schemas']['InboxRoutingRule'];
export type InboxRoutingRuleField = InboxRoutingRule['field'];
export type InboxConfigResponse = components['schemas']['InboxConfigResponse'];
export type InboxFileMetadataResponse = components['schemas']['InboxFileMetadataResponse'];
export type InboxStagedItem = components['schemas']['InboxStagedItem'];
export type InboxSuggestionMatchType = InboxStagedItem['suggestionMatchType'];
export type InboxScanResponse = components['schemas']['InboxScanResponse'];

export type AdminSystemDiagnostics = ApiResponse<'/api/admin/system', 'get'>;
export type AdminMemorySample = AdminSystemDiagnostics['history'][number];
