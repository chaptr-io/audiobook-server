import type { ApiRequestBody, ApiResponse } from '../../lib/api/typed-client';
import type { components } from '../api.generated';

export type AuthorRef = components['schemas']['AuthorRef'];

export type LibraryIconName =
  | 'headphones'
  | 'book'
  | 'book-open'
  | 'library'
  | 'rocket'
  | 'zap'
  | 'radio'
  | 'sparkles'
  | 'sword'
  | 'ghost'
  | 'globe'
  | 'compass'
  | 'flame'
  | 'heart'
  | 'skull'
  | 'crown'
  | 'music'
  | 'mic'
  | 'folder'
  | 'star'
  | 'wand'
  | 'brain'
  | 'shield'
  | 'scroll';

export type BookNumberPadding = components['schemas']['BookNumberPadding'];
export type LibraryOrganizationConfig = components['schemas']['LibraryOrganizationConfig'];
export type LibrarySummary = components['schemas']['LibrarySummary'];
export type FilesystemBrowseResponse = components['schemas']['FilesystemBrowseResponse'];
export type MatchMethod = components['schemas']['MatchMethod'];
export type BookLoudness = components['schemas']['BookLoudness'];
export type BookSummary = components['schemas']['BookSummary'];
export type BookReviewsResponse = components['schemas']['BookReviewsResponse'];
export type BookReviewItem = BookReviewsResponse['reviews'][number];
export type BookReviewsProvider = NonNullable<BookReviewsResponse['availableProviders']>[number];
export type BookPathHistoryResponse = components['schemas']['BookPathHistoryResponse'];
export type BookVersion = components['schemas']['BookVersion'];
export type BookDetail = components['schemas']['BookDetail'];
export type MissingBookSummary = components['schemas']['MissingBookSummary'];
export type MissingLibraryResponse = ApiResponse<'/api/admin/library/missing', 'get'>;
export type BookWithMissingTracks = NonNullable<
  MissingLibraryResponse['booksWithMissingTracks']
>[number];
export type PreviewBook = components['schemas']['PreviewBook'];
export type SeriesSummary = components['schemas']['SeriesSummary'];
export type SeriesDetail = components['schemas']['SeriesDetail'];
export type DiscoverSeriesCandidate = components['schemas']['DiscoverSeriesCandidate'];
export type SeriesDiscoveryProvider = DiscoverSeriesCandidate['providers'][number];
export type TrackSeriesPayload = ApiRequestBody<'/api/series/track', 'post'>;
export type TrackedBookSummary = components['schemas']['TrackedBookSummary'];
export type DiscoverBookCandidate = components['schemas']['DiscoverBookCandidate'];
export type BookDiscoveryProvider = DiscoverBookCandidate['source'];
export type CreateTrackedBookPayload = ApiRequestBody<'/api/tracked-books', 'post'>;
export type UpdateTrackedBookPayload = ApiRequestBody<'/api/tracked-books/{id}', 'patch'>;
export type AudibleMissingBook = components['schemas']['AudibleSeriesMissingBook'];
export type MissingBookDetail = ApiResponse<'/api/missing-books/audible/{asin}', 'get'>;

export interface MissingBookDetailPreview {
  title: string;
  authorLabel?: string | null;
  narrators?: string[];
  coverUrl?: string | null;
  publishedDate?: string | null;
  publishedYear?: number | null;
  durationSec?: number | null;
  rating?: number | null;
  ratingCount?: number | null;
  asin?: string | null;
  audibleUrl?: string;
  sequence?: string | null;
  seriesId?: string | null;
  seriesName?: string | null;
  source?: 'audible' | 'gap';
  isUpcoming?: boolean;
  isUnmonitored?: boolean;
}

export type MissingSeriesDetailBook = components['schemas']['MissingSeriesDetailBook'];
export type MissingSeriesDetail = ApiResponse<'/api/missing-series/detail', 'get'>;

export interface MissingSeriesDetailPreview {
  name: string;
  primaryAuthor?: string | null;
  authors?: string[];
  narrators?: string[];
  description?: string | null;
  publisher?: string | null;
  genres?: string[];
  tags?: string[];
  coverUrls?: string[];
  bookCount?: number;
  releasedCount?: number;
  upcomingCount?: number;
}

export type AudibleAuthorMissingBook = components['schemas']['AudibleAuthorMissingBook'];
export type NarratorAudibleMissingResponse =
  components['schemas']['NarratorAudibleMissingResponse'];
export type AuthorSummary = components['schemas']['AuthorSummary'];
export type AuthorDetail = components['schemas']['AuthorDetail'];
export type AudnexusAuthorMatch = components['schemas']['AudnexusAuthorMatch'];
export type NarratorSummary = components['schemas']['NarratorSummary'];
export type NarratorDetail = components['schemas']['NarratorDetail'];
export type ScanRun = components['schemas']['ScanRun'];

export type ScanPhase =
  | 'discovering'
  | 'scanning'
  | 'finalizing'
  | 'cancelling'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'aborted';

export type ScanBookAction = 'added' | 'updated' | 'missing';

export type ServerSearchResponse = ApiResponse<'/api/search', 'get'>;
export type ServerSearchMissingBookItem = ServerSearchResponse['missingBooks'][number];

export type AudioIdentifySettings = components['schemas']['AudioIdentifySettings'];
export type AudioIdentifyProvider = AudioIdentifySettings['provider'];
export type AudioIdentifyResult = ApiResponse<'/api/books/{id}/identify-audio', 'post'>;
export type WhisperContainerStatus = components['schemas']['WhisperContainerStatus'];
export type WhisperContainersResponse = components['schemas']['WhisperContainersResponse'];
export type WhisperContainerId = WhisperContainerStatus['id'];
