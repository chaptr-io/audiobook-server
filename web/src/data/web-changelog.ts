export interface WebChangelogEntry {
  version: string;
  date: string;
  title: string;
  changes: string[];
}

export const WEB_CHANGELOG: WebChangelogEntry[] = [
  {
    version: '1.105.11',
    date: '2027-01-02',
    title: 'Security & Production Hardening',
    changes: [
      'Hardened ebook reader sandboxing, CSP enforcement, and download permissions',
      'Replaced docker-socket-proxy with an allowlisted internal sidecar and defaulted TRUST_PROXY to false',
      'Hardened auth audiences, OIDC validation, filesystem/FFmpeg/ZIP limits, backup restore locking, and service worker account isolation',
    ],
  },
  {
    version: '1.105.10',
    date: '2027-01-02',
    title: 'Audit and polish all 17 UI locales',
    changes: [
      'Localized the ebook reader controls, settings sheet, table of contents, PDF toolbar, and multi-file switcher across all 17 languages.',
      'Polished phrasing, compact button labels, typography, and CLDR plural forms (ar, he, pl, ru) while removing obsolete language selector keys.',
    ],
  },
  {
    version: '1.105.9',
    date: '2027-01-01',
    title: 'Shared URL query-param helper',
    changes: [
      'Centralized typed URL query-parameter parsing, history-safe updates, and debounced search syncing across Stats, History, Settings, Admin, Themes, Search Results, and Releases views.',
    ],
  },
  {
    version: '1.105.8',
    date: '2027-01-01',
    title: 'Typed changelog and Hardcover sync requests',
    changes: [
      'Route changelog and web version checks through the shared typed API client for consistent timeouts and transient-error retries.',
      'Switch bulk Hardcover sync requests to use the typed JSON request body instead of the raw escape hatch.',
    ],
  },
  {
    version: '1.105.7',
    date: '2027-01-01',
    title: 'Fix Full-Screen Ebook Reader Chrome on Multi-Ebook Routes',
    changes: [
      'Fixed ebook reader routes with an explicit ebook ID (/books/:id/read/:ebookId) so Android native mini-player and bottom navigation chrome hide properly in Read mode and arrow-key hotkeys stay scoped to page turns.',
    ],
  },
  {
    version: '1.105.6',
    date: '2027-01-01',
    title: 'Modularize remaining server & web modules and remove dead exports',
    changes: [
      'Split library scanner, relations, organizer executor, audio-identify, and remote sync into focused modules; prune unused schema row types',
      'Split AddSeriesPage, useJobToastTracker, EbookReaderPage, useLibraryWorkspaceData, DownloadsContext, and PlayerContext with new characterization/unit tests',
      'Remove remaining unused web helper exports',
    ],
  },
  {
    version: '1.105.5',
    date: '2027-01-01',
    title: 'Modularize server & web modules and remove dead code',
    changes: [
      'Split Hardcover client/sync, audio converter, metadata embedder, and oversized admin/book-match/sync routes into focused modules',
      'Split library filtering, filter popover, BookMatchPanel, and InboxManualMatchModal; consolidate formatters, ConfirmModal, and browse view-pref hooks',
      'Remove orphaned app-refresh plumbing, dead exports/API helpers, and duplicated server lib helpers',
    ],
  },
  {
    version: '1.105.4',
    date: '2027-01-01',
    title: 'Search & metadata matching audit fixes',
    changes: [
      'Harden library FTS5, /api/search, and browse access controls with secondary-series indexing, LIKE escaping, and diacritic/multi-token parity',
      'Fix external metadata provider pooling, rate-limit gates, disqualified score capping, abort propagation, and Hardcover/Match UI stale states',
      'Improve Unicode book/series discovery clustering and add /search route support for Android voice search',
    ],
  },
  {
    version: '1.105.3',
    date: '2027-01-01',
    title: 'Library Audit Security, Stability & Offline Fixes',
    changes: [
      'Fixed crashes when sorting missing released books by rating and when filtering author missing books',
      'Hardened narrator refresh admin authorization, tracked/cached URL validation, explicit-content filtering, and unmonitored release counts',
      'Improved offline workspace resilience, All-Libraries organization filtering, Unicode duplicate-author detection, and library/series modal polish',
    ],
  },
  {
    version: '1.105.2',
    date: '2027-01-01',
    title: 'Dramatized Section Missing Pill',
    changes: [
      'Moved the dramatized missing count pill from the top series header into the Dramatized Adaptations section header',
    ],
  },
  {
    version: '1.105.1',
    date: '2027-01-01',
    title: 'Fix Edition Filter Visibility',
    changes: [
      'Fixed the All Editions / Standard / Dramatized selector disappearing on the series detail page when filtering to a single edition',
    ],
  },
  {
    version: '1.105.0',
    date: '2027-01-01',
    title: 'Separate Dramatized Series Section',
    changes: [
      'Separated dramatized editions (both owned and missing) into a dedicated Dramatized Adaptations section on the series detail page',
      'Updated the series detail header to show standard vs. dramatized book breakdowns and separate dramatized missing counts',
    ],
  },
  {
    version: '1.104.3',
    date: '2027-01-01',
    title: 'Dramatized Badge Placement',
    changes: [
      'Moved the Dramatized badge to the bottom-left of missing series book cards so it no longer overlaps the top-right series sequence badge',
    ],
  },
  {
    version: '1.104.2',
    date: '2027-01-01',
    title: 'Tracked Series Provider Badges',
    changes: [
      'Show contributing metadata providers (Audible, Hardcover, Manual) in the metadata section of tracked series pages.',
    ],
  },
  {
    version: '1.104.1',
    date: '2027-01-01',
    title: 'Delete Tracked Books With Series',
    changes: [
      'Deleting a tracked series now also removes tracked books belonging to that series (including vs./versus spelling variants)',
    ],
  },
  {
    version: '1.104.0',
    date: '2027-01-01',
    title: 'Multiple Ebooks per Book',
    changes: [
      'Attach multiple ebook files (EPUB, PDF, AZW3, MOBI, FB2, CBZ) to a single book with optional labels and primary selection',
      'Track reading progress and Read-Along audio-text alignments independently per ebook file',
      "Added an Ebooks section on Book Detail and an in-reader switcher to jump between a book's ebooks",
      'Updated scanner grouping, Inbox attachment, organizer, recycle bin, backups, offline downloads (IndexedDB v6), and server-to-server sync for multi-ebook books',
    ],
  },
  {
    version: '1.103.34',
    date: '2027-01-01',
    title: 'Inbox Merge Banner Wording',
    changes: [
      'Updated the Inbox audio merge banner to read "Add audiobook to existing book" to match "Add EPUB to existing book"',
    ],
  },
  {
    version: '1.103.33',
    date: '2027-01-01',
    title: 'Use ebook providers in Quick Match',
    changes: [
      'Detect ebook-only books in Quick Match so Auto mode uses the configured Ebook Providers list instead of searching Audible.',
      'Format Quick Match result messages with external provider IDs when a match has no ASIN.',
    ],
  },
  {
    version: '1.103.32',
    date: '2027-01-01',
    title: 'Fix ebook auto-match filename leak',
    changes: [
      'Recognize ebook file extensions, skip ebook format subfolders, and parse double-dash ebook filenames cleanly during metadata matching.',
      'Use the primary quick-match query planner instead of UI suggestion chips for auto-search and fallback metadata queries.',
      'Search exact book metadata fields first on Match page load and Quick Match, automatically falling back to path/filename cues only when the title is missing/placeholder or the first pass does not return a confident match.',
    ],
  },
  {
    version: '1.103.31',
    date: '2027-01-01',
    title: 'Standalone ebook Manage menu labels',
    changes: [
      'Show Ebook / Replace Ebook / Delete Ebook labels instead of Companion Ebook / Delete Audiobook in the Manage menu for standalone ebooks without audio tracks',
    ],
  },
  {
    version: '1.103.30',
    date: '2027-01-01',
    title: 'Preserve Existing Metadata on Empty Match Fields',
    changes: [
      'Uncheck empty provider fields by default in Book Match and Inbox Manual Match so existing metadata is not cleared accidentally',
      "Show the '(clears field)' warning in Book Match only when an empty field with an existing value is manually checked",
    ],
  },
  {
    version: '1.103.29',
    date: '2027-01-01',
    title: 'Library Audit Hardening & Offline Polish',
    changes: [
      'Hardened library file isolation, scanner cross-library move handling, FTS/admin filtering, and ABS pagination',
      'Improved offline workspace browsing, IndexedDB snapshot accuracy, SSE coalescing, and library filter/sort/selection UX',
    ],
  },
  {
    version: '1.103.28',
    date: '2027-01-01',
    title: 'Inbox Selection Scroll Stability',
    changes: [
      'Keep the bulk Assign library selector mounted (disabled when nothing is selected) so the Inbox toolbar height no longer shifts the list when toggling selections.',
    ],
  },
  {
    version: '1.103.27',
    date: '2027-01-01',
    title: 'Web Library Display, Selection & Theme Polish',
    changes: [
      'Fixed visual-order Shift-click selection, grid virtualizer meta-line heights, All-Libraries series scoping, and Bayesian rating/progress consistency',
      'Fixed light-theme series completion badges, BookCard badge overlap, AlphaRail sticky clearance, Missing Books mobile table layout, and LibraryFormPage browser recovery',
    ],
  },
  {
    version: '1.103.26',
    date: '2027-01-01',
    title: 'Web Library Navigation, Sync & Filtering Fixes',
    changes: [
      'Fixed browser/Android Back filter traps, malformed library URL crashes, offline partial-snapshot loading hangs, and All-Libraries live progress sync',
      'Added active Format filter chip and clear support, improved Missing Books empty/list views and sorting, and reduced filter popover re-renders',
    ],
  },
  {
    version: '1.103.25',
    date: '2027-01-01',
    title: 'Library & Scanner Integrity Fixes',
    changes: [
      'Hardened library folder creation/editing with atomic transactions, canonical path-safety and overlap validation, and active file-job guards',
      'Fixed scanner subfolder track-deletion updates, cross-library move recovery hydration, ellipsis file paths, GET /api/books filtering/pagination, ABS compat queries, and library stats accuracy',
    ],
  },
  {
    version: '1.103.24',
    date: '2027-01-01',
    title: 'Web & Service Worker Offline/Downloads Hardening',
    changes: [
      'Isolate cross-user offline sync & active downloads on logout/switch with epoch guards, Web Lock serialization, and abort-and-drain teardown',
      'Populate hasAudio, hasEbook, and updatedAt on Web downloads, fix multi-track progress sorting & series badges, and preserve per-book audio overrides during offline reconciliation',
      'Clean orphaned Cache Storage tracks on download failures, stage single-track re-downloads, harden EPUB/cover auth retries, fix SW bookmark rename ordering & 401/lie-fi handling, and queue single-book downloads',
    ],
  },
  {
    version: '1.103.23',
    date: '2027-01-01',
    title: 'Server Progress, Archive & Batch Download Hardening',
    changes: [
      'Remap soft-missing and trashed-version track IDs on progress sync, eliminate redundant offset queries, and make delta sync boundary inclusive',
      'Guard archived EPUB reading progress restoration against untagged title-only collisions',
      'Emit library update events on chapter edits, fix fallback bookmark/history timestamps on track deletion, and release aborted batch ZIP slots while supporting non-primary active versions',
    ],
  },
  {
    version: '1.103.22',
    date: '2027-01-01',
    title: 'Modularize books/inbox routes, BookDetailPage, and AuthenticatedAppShell',
    changes: [
      'Refactored server books and inbox routes into sub-registrars, and extracted hooks and presentational components from BookDetailPage and AuthenticatedAppShell with no behavior changes.',
    ],
  },
  {
    version: '1.103.21',
    date: '2027-01-01',
    title: 'Refactor PlayerContext into modular hooks',
    changes: [
      'Extracted track loading/stream recovery, progress sync/heartbeat, standby hydration, and playback activity/autoplay hooks from PlayerContext.tsx and fixed a missing memo dependency for narratorDiscoveryIncludeHardcover.',
    ],
  },
  {
    version: '1.103.20',
    date: '2027-01-01',
    title: 'Modularize BatchJobManager',
    changes: [
      'Refactored batch-jobs.ts by extracting conflict evaluation, telemetry, lifecycle controls, and the sequential item runner into server/src/services/batch/ with no behavior changes.',
    ],
  },
  {
    version: '1.103.19',
    date: '2026-12-31',
    title: 'Modularize user-data-sync services',
    changes: [
      'Refactored user-data-sync.ts and user-data-sync-catalog.ts into focused category modules under server/src/services/user-data-sync/ with no behavior changes.',
    ],
  },
  {
    version: '1.103.18',
    date: '2026-12-31',
    title: 'Modularize InboxPage',
    changes: [
      'Refactored InboxPage into dedicated hooks, pure item-mutation helpers, and presentational components under web/src/components/inbox/ with no behavior changes.',
    ],
  },
  {
    version: '1.103.17',
    date: '2026-12-31',
    title: 'Player UI, Accessibility & Offline Parity Fixes',
    changes: [
      'Prevented mobile scrubber drags from triggering Now Playing sheet minimize, added focus trapping/inert background and keyboard unlock to the mobile player sheet and lock overlay, and updated live scrub-preview progress labels.',
      'Aligned player parity across desktop and mobile web: hid Bookmarks/History tabs on Inbox previews, enabled single-track Tracks modal access and offline download removal on mobile, added failed-download details/dismissal, and confirmed active download cancels on desktop.',
      'Fixed File Info to report live playbackSource, removed the redundant mobile 0 dB Volume Boost Reset button, and hardened BookmarksModal Escape handling.',
    ],
  },
  {
    version: '1.103.16',
    date: '2026-12-31',
    title: 'Gemini Structured Output Schema',
    changes: [
      'Use native Gemini responseSchema for audiobook audio identification instead of prompt-level JSON coercion and regex extraction',
    ],
  },
  {
    version: '1.103.15',
    date: '2026-12-31',
    title: 'Offline Sync, Ratings, & Frontend Performance',
    changes: [
      'Queued offline player preference and note edits in IndexedDB so they sync cleanly on reconnect (Web and Android WebView) without being overwritten by stale server snapshots',
      'Fixed My Rating sorting for collapsed series groups using Bayesian weighted ratings',
      'Reduced re-renders in MobileMiniPlayer, settings panels, and entity detail pages; virtualized long chapter, track, and job-result lists; migrated Book Detail to shared PageHeader',
    ],
  },
  {
    version: '1.103.14',
    date: '2026-12-31',
    title: 'Server Concurrency, Narrator Batch Check & Refactoring',
    changes: [
      'Wired loudness, silence detection, Whisper slicing, ffprobe, cover extraction, and audio conversion into the shared media subprocess limiter without re-entrant deadlocks.',
      'Added the check_narrators_audible batch job (POST /api/narrators/batch/check-audible) with live toast progress and cached Audible missing-book parsing.',
      'Hardened chained symlink checks in file-transfer, unified cover activation into BookCoverService, typed recycle-bin previews, and cleaned up server layer and helper duplication.',
    ],
  },
  {
    version: '1.103.13',
    date: '2026-12-31',
    title: 'Server Security, Sync & Async I/O Hardening',
    changes: [
      'Hardened Whisper alignment and S2S settings import with SSRF/DNS-pinning validation, and kept synced companion ebooks isolated in managed storage.',
      'Converted EPUB text extraction, chapter/loudness sidecar writes, and 50–150 MiB ebook/alignment I/O to non-blocking async operations.',
      'Added book-history revert mutation locking, temp-sweep symlink guards, Android < 1.22.0 series/author ebook filtering, and overallPositionSec on collection shelf items.',
    ],
  },
  {
    version: '1.103.12',
    date: '2026-12-31',
    title: 'Dependency & Fontsource v6 Updates',
    changes: [
      'Updated server and web packages including Hono, music-metadata, TanStack Query/Virtual, Tiptap, Lucide icons, Oxlint/Oxfmt, and Knip.',
      'Upgraded @fontsource-variable/inter to v6 (WOFF2-only variable font build).',
    ],
  },
  {
    version: '1.103.11',
    date: '2026-12-31',
    title: 'Property-Checker Coverage for Batch Job Lifecycle',
    changes: [
      'Extracted pure batch job cancel/pause/resume lifecycle helpers and added exhaustive property-checker verification',
    ],
  },
  {
    version: '1.103.10',
    date: '2026-12-31',
    title: 'Property-Checker Coverage for Semaphore & Web Player',
    changes: [
      'Added exhaustive property tests for priority semaphore scheduling, Web stream recovery, and time-update gating',
    ],
  },
  {
    version: '1.103.9',
    date: '2026-12-31',
    title: 'Property-Checker Coverage for Locks & Auth Refresh',
    changes: [
      'Added exhaustive state-machine property tests for SyncMutationLockRegistry and refresh-token rotation',
    ],
  },
  {
    version: '1.103.8',
    date: '2026-12-31',
    title: 'Non-blocking async EPUB/ebook archive processing',
    changes: [
      'Offloaded EPUB embedding and EPUB/CBZ/FBZ metadata extraction from sync fflate to non-blocking async unzip/zip and fs/promises',
    ],
  },
  {
    version: '1.103.7',
    date: '2026-12-31',
    title: 'Async sidecar/recycle-bin I/O & sync endpoint cleanup',
    changes: [
      'Migrated sidecar cover writes and remaining recycle-bin filesystem helpers to non-blocking async I/O',
      'Removed deprecated synchronous batch delete, inbox split, and audio identify endpoints in favor of async /start jobs',
      'Added 12-second server deadlines to single-entity Audible/Hardcover missing-book lookups',
    ],
  },
  {
    version: '1.103.6',
    date: '2026-12-31',
    title: 'Simplified Inbox EPUB Attach UX',
    changes: [
      'Removed the confusing "Create as new instead" button on matched Inbox EPUB/audio items and clarified the banner to "Add EPUB to existing book"; switching the target library dropdown now automatically detaches into a separate book in the chosen library (and reattaches if switched back)',
    ],
  },
  {
    version: '1.103.5',
    date: '2026-12-31',
    title: 'Auto-canonicalize author and narrator spellings',
    changes: [
      'Automatically match incoming author and narrator spelling variants (such as initials spacing, diacritics, and Last, First order) to existing library entities during Inbox scans, manual Inbox searches, and book metadata syncs',
      'Reconcile brand-new author and narrator spelling differences across items in the same Inbox batch before computing destination folders',
    ],
  },
  {
    version: '1.103.4',
    date: '2026-12-31',
    title: 'Async sidecar sync, modular batch manager & media pipeline bounds',
    changes: [
      'Converted sidecar metadata sync to non-blocking async I/O with bounded concurrency, added /tmp disk-space pre-flight checks, head+tail PDF metadata reads, streaming EPUB SHA-256 hashing, and alignment subprocess timeout escalation',
      'Relocated shared Zod schemas to server/src/lib/schemas, extracted BatchJobManager persistence/locks/caches modules, and unified auto-match fallback cascade helpers',
    ],
  },
  {
    version: '1.103.3',
    date: '2026-12-31',
    title: 'Server security, sync & performance hardening',
    changes: [
      'Wired ebook alignment jobs into pause/resume and retry, added archived reading progress to server-to-server sync, and added mutation locks & sidecar sync coverage',
      'Enforced symlink realpath checks on audio streaming, added legacy Android (< 1.22.0) ebook-only compatibility, converted recycle-bin purge/list to async, added shared FFmpeg concurrency limits, and pushed stats aggregations into SQLite with cached smart-collection catalog evaluation',
    ],
  },
  {
    version: '1.103.2',
    date: '2026-12-31',
    title: 'Server architecture & recycle bin hardening',
    changes: [
      'Moved Recycle Bin book deletion to non-blocking async file moves and included .jpeg sidecar covers when trashing standalone books',
      'Broke circular server module imports and cleaned up route/service layering',
    ],
  },
  {
    version: '1.103.1',
    date: '2026-12-31',
    title: 'Default All Libraries On & Shared Library Settings',
    changes: [
      "Defaulted the 'All Libraries' option to on across Library, Recent & Upcoming Releases, Author, and Narrator views when multiple libraries exist",
      'Made all libraries share the same persisted Library page filter settings instead of storing separate filters per library',
    ],
  },
  {
    version: '1.103.0',
    date: '2026-12-31',
    title: 'All Libraries Toggle in Library View Menu',
    changes: [
      "Added an 'All Libraries' switch to the Library page View menu to display books, series, and tracked items across all accessible libraries with library badges",
    ],
  },
  {
    version: '1.102.14',
    date: '2026-12-31',
    title: 'Exclude Ebook-Only Books From File Metadata Check',
    changes: [
      'Excluded ebook-only books (books without audio tracks) from the Library File Metadata filter and unchecked embedded-metadata banner count so they no longer trigger a stuck Check Unchecked Books prompt.',
    ],
  },
  {
    version: '1.102.13',
    date: '2026-12-31',
    title: 'Remove Inline Delete Icon from Tracked Book Cards',
    changes: [
      'Removed the inline delete icon button from tracked book cards so removal is handled from the tracked book detail page instead.',
    ],
  },
  {
    version: '1.102.12',
    date: '2026-12-31',
    title: 'Sync Tracked Books With Series Library',
    changes: [
      'Updating a tracked series library or name now keeps matching tracked books in sync so they stay grouped in the same library.',
    ],
  },
  {
    version: '1.102.11',
    date: '2026-12-31',
    title: 'Align Tracked & Missing Book Detail Layout',
    changes: [
      'Redesigned tracked and missing book detail pages to match the book detail page header, Links and Manage controls, cover and action pill layout, metadata grid, and collapsible description accordion.',
    ],
  },
  {
    version: '1.102.10',
    date: '2026-12-31',
    title: 'Inbox Hardening & Reliability Fixes',
    changes: [
      'Hardened inbox ebook/path validation, .recycle-bin guards, and safe merge_audio sidecar rollbacks',
      'Fixed inbox cache pruning, split-folder persistence, async folder splitting, consolidated batch activity history, and UI/modal regressions',
    ],
  },
  {
    version: '1.102.9',
    date: '2026-12-31',
    title: 'Inbox Reliability, Security & UX Fixes',
    changes: [
      'Fixed async Recycle Bin delete paths, transactional import rollbacks, path safety, and OpenAPI schema validation',
      'Fixed delta preview patch races, local cover previews, folder drag-and-drop uploads, modal chrome, and card memoization',
    ],
  },
  {
    version: '1.102.8',
    date: '2026-12-31',
    title: 'Separate Inbox Audiobook & Ebook Cards',
    changes: [
      'Always stage audiobooks and ebooks as separate Inbox import cards even when they share a folder or filename stem.',
      'Safeguard Inbox import, recycle/delete, and intra-batch duplicate checks when both media types live in the same folder.',
    ],
  },
  {
    version: '1.102.7',
    date: '2026-12-31',
    title: 'Plain Text for Unchecked Match Fields',
    changes: [
      'Rendered unchecked New Staged fields as plain text in the Inbox Match Book Metadata review table, switching to editable inputs only when checked.',
    ],
  },
  {
    version: '1.102.6',
    date: '2026-12-31',
    title: 'Auto-Resize Match Description Editor',
    changes: [
      'Made the New Staged description textarea in the Inbox Match Book Metadata modal auto-expand to show the full description and fill the row height.',
    ],
  },
  {
    version: '1.102.5',
    date: '2026-12-31',
    title: 'Inline Editable Match Review Table',
    changes: [
      'Renamed Inbox Match Book Metadata review columns to Current Staged and New Staged, with inline editable inputs in the New Staged column that auto-check edited fields before saving.',
    ],
  },
  {
    version: '1.102.4',
    date: '2026-12-31',
    title: 'Collapsible Inbox Match Search Fields',
    changes: [
      'Made search fields collapsible in the Inbox Match Book Metadata modal and auto-collapsed them after performing a search.',
    ],
  },
  {
    version: '1.102.3',
    date: '2026-12-31',
    title: 'Inbox Match Selection Polish',
    changes: [
      'Kept Inbox Match Book Metadata search query inputs untouched when selecting a search result.',
      'Defaulted unchanged (Same) fields to unchecked in the Before/After review table while keeping Save enabled when all fields match.',
    ],
  },
  {
    version: '1.102.2',
    date: '2026-12-31',
    title: 'Hide Identify from Audio in Ebook Match Mode',
    changes: [
      'Hid the Identify from Audio panel when matching in Ebook mode for combo books in both Inbox and Library match views.',
    ],
  },
  {
    version: '1.102.1',
    date: '2026-12-31',
    title: 'Inbox Match Modal Read Button',
    changes: [
      'Added the Read preview button to the right of the audio play controls in the Inbox Match Book Metadata modal header when an ebook is present.',
    ],
  },
  {
    version: '1.102.0',
    date: '2026-12-31',
    title: 'Inbox Combo File Metadata Tabs',
    changes: [
      'Added Audiobook and Ebook tabs to the Inbox Embedded File Metadata modal for combo imports, with per-field apply from ebook tags.',
      'Exposed raw embedded ebook metadata tags (EPUB OPF, FB2, CBZ ComicInfo, MOBI/AZW3 EXTH, and PDF Info) in the Inbox file inspector.',
    ],
  },
  {
    version: '1.101.7',
    date: '2026-12-31',
    title: 'Library suggestion reason inside dropdown',
    changes: [
      'Moved library auto-selection reason badges in Inbox and Add Series into the library dropdown menu header so they only appear when the dropdown is opened.',
    ],
  },
  {
    version: '1.101.6',
    date: '2026-12-31',
    title: 'Structured Inbox Group Header',
    changes: [
      'Organized Inbox folder, series, and narrator group header details into an aligned label/value grid matching book cards',
    ],
  },
  {
    version: '1.101.5',
    date: '2026-12-31',
    title: 'Smooth Inbox Initial Load',
    changes: [
      'Wait for inbox config, cached scan results, and libraries before painting the Inbox page on cold load or refresh so components appear together instead of popping in stages.',
    ],
  },
  {
    version: '1.101.4',
    date: '2026-12-31',
    title: 'Hide Unmonitor Eyeball Icon on Cards and Lists',
    changes: [
      'Remove the per-book Unmonitor/Re-monitor eyeball icon button from book cards, grouped release cards, and list rows so it only appears on book detail pages.',
    ],
  },
  {
    version: '1.101.3',
    date: '2026-12-31',
    title: 'Inbox Performance Optimizations',
    changes: [
      'Accelerated Inbox scanning, destination previewing, and multi-book imports by reusing library snapshots, replacing O(N^2) path-overlap checks with sorted sweeps, debouncing scan-cache writes, caching path validation, and running post-import loudness analysis asynchronously after releasing library locks.',
      'Improved Inbox UI responsiveness with memoized cards and groups, deferred search filtering, structural preview reconciliation, lazy thumbnailed covers, throttled concurrent uploads, and parallel recycle-bin track probing.',
    ],
  },
  {
    version: '1.101.2',
    date: '2026-12-31',
    title: 'Missing book card layout',
    changes: [
      'Move the unmonitor button to the right of the book title on missing series book cards',
    ],
  },
  {
    version: '1.101.1',
    date: '2026-12-31',
    title: 'Series Discovery Collage & Full Book List',
    changes: [
      'Ignore decimal sequence novellas and prefer Audible covers when building 2x2 series cover collages in Add New search',
      'Removed the 25-book truncation cap on discovered series book lists in Add New search',
    ],
  },
  {
    version: '1.101.0',
    date: '2026-12-31',
    title: 'Multi-Format Ebook & PDF Support',
    changes: [
      'Added native support for PDF, AZW3, MOBI, AZW, FB2, FB2.ZIP, FBZ, and CBZ ebooks across library scanning, inbox, uploads, reader, organizer, recycle bin, and server-to-server sync',
      'Added a built-in offline-capable PDF canvas reader with zoom, fit-width/page, dark mode, outline TOC, and page progress tracking',
      'Gated EPUB-only Read-Along alignment and OPF metadata embedding cleanly for non-EPUB formats',
    ],
  },
  {
    version: '1.100.0',
    date: '2026-12-31',
    title: 'Combo Ebook Matching & EPUB Metadata Embedding',
    changes: [
      'Added an Audiobook / Ebook mode toggle in Inbox and Book Detail Match modals for combo items so you can search ebook providers and cherry-pick fields like clean covers or ISBNs.',
      'Added EPUB OPF metadata and cover art embedding to MetadataEmbedder (single-book, Match + Embed, and Batch Embed) while preserving chapter content and audio-ebook alignments.',
    ],
  },
  {
    version: '1.99.2',
    date: '2026-12-31',
    title: 'Side-by-Side Inbox Match Diff',
    changes: [
      'Show Before and After metadata fields and covers side-by-side when reviewing a selected match in the Inbox Match Book Metadata modal',
    ],
  },
  {
    version: '1.99.1',
    date: '2026-12-30',
    title: 'Collapse Raw Tags by Default',
    changes: [
      'Collapsed the Raw Tags section by default in the Inbox Embedded File Metadata modal.',
    ],
  },
  {
    version: '1.99.0',
    date: '2026-12-30',
    title: 'Recycle Bin EPUB Preview',
    changes: [
      'Added a Read button to Recycle Bin ebook items (both recycled library books and recycled inbox EPUBs) using the shared interactive EPUB preview modal.',
    ],
  },
  {
    version: '1.98.5',
    date: '2026-12-30',
    title: 'Relocate Broken Calibre Split TOCs Across Spine',
    changes: [
      'Scan all linear spine sections when a broken EPUB TOC points every entry to a single split file without anchors, computing accurate percentages and working navigation for all chapters.',
    ],
  },
  {
    version: '1.98.4',
    date: '2026-12-30',
    title: 'Recover Broken EPUB TOC Bookmarks',
    changes: [
      "Automatically synthesize a working Table of Contents from spine sections when an EPUB's declared TOC bookmarks fail to resolve or collapse onto dead anchors in a single section.",
      'Locate chapter headings by title and fall back to fraction-based navigation when a single-section EPUB has broken TOC anchors.',
    ],
  },
  {
    version: '1.98.3',
    date: '2026-12-30',
    title: 'Fix Audio Identify Initials & Publisher Parsing',
    changes: [
      'Fixed Identify from Audio cutting off author and narrator names containing initials (e.g., B.V. Larson, J. R. R. Tolkien, R.C. Bray) at the first period.',
      'Fixed "This is Audible." bleeding into the detected publisher before "<Publisher> presents" (e.g., "Audible. Audible Frontiers" -> "Audible Frontiers").',
    ],
  },
  {
    version: '1.98.2',
    date: '2026-12-30',
    title: 'EPUB TOC Anchor Percentages',
    changes: [
      'Compute accurate Table of Contents chapter percentages from intra-section anchor text offsets when multiple EPUB chapters share a single spine file.',
    ],
  },
  {
    version: '1.98.1',
    date: '2026-12-30',
    title: 'Clean up Match Book Metadata modal header',
    changes: [
      'Removed the Read preview button from the Inbox Match Book Metadata modal header (keeping audio Play preview controls).',
    ],
  },
  {
    version: '1.98.0',
    date: '2026-12-30',
    title: 'Clickable series links on Inbox & Organize',
    changes: [
      'Series names on Inbox cards, Inbox series group headings, and Organize Files rows now link directly to the series page when the series already exists in the library',
    ],
  },
  {
    version: '1.97.4',
    date: '2026-12-30',
    title: 'Fix Inbox match modal mobile overflow',
    changes: [
      'Fixed horizontal overflow in the Inbox Match Book Metadata modal on narrow mobile screens when a search result is selected.',
    ],
  },
  {
    version: '1.97.3',
    date: '2026-12-30',
    title: 'Inbox Media Type Icons',
    changes: [
      'Replaced the EPUB text pill on Inbox cards with top-right ebook and audiobook icons for quicker scanning.',
    ],
  },
  {
    version: '1.97.2',
    date: '2026-12-30',
    title: 'Remove Edit Schema Button from Organize Header',
    changes: ['Removed the Edit Schema button next to Organize in the Organize Files page header.'],
  },
  {
    version: '1.97.1',
    date: '2026-12-30',
    title: 'Inbox Card Header Layout',
    changes: [
      'Moved series above narrator on Inbox and Organize Files cards and formatted below-cover details as aligned Property: Value rows.',
    ],
  },
  {
    version: '1.97.0',
    date: '2026-12-30',
    title: 'Inbox Per-Field Checkboxes & Hardcover Ebook Matching',
    changes: [
      'Add per-field checkboxes to Inbox Embedded Metadata and Manual Match modals so individual matched fields can be selectively reverted, cleared, or excluded.',
      'Improve Hardcover ebook edition selection to match by ASIN first and prefer ebook/Kindle editions over print paperbacks.',
    ],
  },
  {
    version: '1.96.0',
    date: '2026-12-30',
    title: 'Inbox EPUB Preview',
    changes: [
      'Added a Read button on Inbox ebook cards and the Inbox manual match modal to preview staged EPUB files with page navigation and Table of Contents before importing.',
    ],
  },
  {
    version: '1.95.12',
    date: '2026-12-30',
    title: 'Fix overlapping virtualized list items on search',
    changes: [
      'Fixed filtered virtualized lists (such as Inbox search results) overlapping subsequent sections like Import History after search/filter changes.',
    ],
  },
  {
    version: '1.95.11',
    date: '2026-12-30',
    title: 'Clickable Provider Pills',
    changes: [
      'Made Audible and Hardcover provider pills on Add New book and series results clickable links to the respective provider pages',
      'Made matched provider pills on Inbox cards clickable links to the matched provider entry',
    ],
  },
  {
    version: '1.95.10',
    date: '2026-12-30',
    title: 'Preserve Hyphenated Title Codes in Metadata Search',
    changes: [
      'Preserve leading zeros in uppercase hyphenated codes (such as CV-01 or SCP-01) during metadata search query normalization while still normalizing zero-padded book numbers.',
    ],
  },
  {
    version: '1.95.9',
    date: '2026-12-30',
    title: 'Deduplicate Series in Match Queries',
    changes: [
      'Avoid repeating the series name and book number in metadata search queries when the book title already includes them.',
    ],
  },
  {
    version: '1.95.8',
    date: '2026-12-30',
    title: 'Configurable Ebook Auto-Match Providers',
    changes: [
      'Added a separate configurable Ebook Providers order and toggle list (Hardcover, Apple Books, Google Books, Open Library) in Admin → Auto Match Providers & Rules, independent of Audiobook Providers, with Apple Books ebook catalog search support',
      'Hid Audible region and narrator inputs for ebook-only items in Inbox and Book Detail Match panels',
    ],
  },
  {
    version: '1.95.7',
    date: '2026-12-30',
    title: 'Single Unified Home Progress',
    changes: [
      'Show a single furthest progress percentage across audio and ebook formats on the Home hero card and In Progress shelf',
    ],
  },
  {
    version: '1.95.6',
    date: '2026-12-30',
    title: 'Ebook Match Providers & Audio Identify',
    changes: [
      'Updated the Auto metadata provider dropdown label and manual Auto search order for ebooks in Inbox and Book Detail to use ebook providers (Hardcover → Google Books → Open Library) with ebook edition preference',
      'Hid Identify from Audio in the Inbox Match modal for ebook items without audio tracks',
    ],
  },
  {
    version: '1.95.5',
    date: '2026-12-30',
    title: 'Ebook Sync, Reader & Format Polish',
    changes: [
      'Completed server-to-server sync for managed EPUBs and Whisper alignments, plus offline background reading-progress sync and PWA zip precaching.',
      'Hardened EPUB reader navigation, 2-column spread highlighting, scrolled-mode auto-scroll, and ebook-only guards across library, batch, and detail screens.',
    ],
  },
  {
    version: '1.95.4',
    date: '2026-12-30',
    title: 'Wire Library Format Filter, Ebook Backups & Asset Sync',
    changes: [
      'Wire Library Format filter (Audiobooks, Ebooks, Audio + Ebook, Ebook Only, Audio Only) into Library popover and URL state',
      'Include managed EPUBs & alignments in backups and server-to-server binary sync, archive reading_progress on prune, and add Read actions in Downloads',
    ],
  },
  {
    version: '1.95.3',
    date: '2026-12-30',
    title: 'Harden Ebook Reader, Offline Sync & Ebook-Only Fixes',
    changes: [
      'Fix Service Worker IDB v4 & offline EPUB cache retention, precache reader chunks, and preserve offline reading progress',
      'Fix non-overlapping reader sync banner, Audio Position Sync (Forward/Always Auto), dual-icon hybrid progress, and EPUB security/Unicode filename handling',
    ],
  },
  {
    version: '1.95.2',
    date: '2026-12-30',
    title: 'Stabilize Read-Along Highlighting',
    changes: [
      'Prevent ebook read-along sentence highlights from briefly bouncing back to the previous sentence when player time updates arrive with slight latency jitter',
    ],
  },
  {
    version: '1.95.1',
    date: '2026-12-30',
    title: 'Recycle Bin EPUB Fixes',
    changes: [
      'Extract embedded EPUB cover art for recycled Inbox eBooks',
      'Show EPUB badge, hide Play button, and fix Restore/Delete modal wording for recycled eBooks',
    ],
  },
  {
    version: '1.95.0',
    date: '2026-12-30',
    title: 'Ebook-Only Library & Inbox Support',
    changes: [
      'Add first-class ebook-only (.epub) books in unified libraries with OPF metadata extraction, customizable ebook organization schemas, and 2-way Inbox EPUB/audiobook workflows',
      'Add ebook-only auto-match providers, unified Continue/In Progress tracking, web offline EPUB downloads with queued reading progress sync, and Android offline reader bridge',
    ],
  },
  {
    version: '1.94.14',
    date: '2026-12-30',
    title: 'Hide loudness analysis for ebook inbox imports',
    changes: [
      'Hide the loudness analysis indicator and use ebook-appropriate copy in the Inbox import confirmation modal when importing only ebooks.',
      'Skip server-side loudness analysis when attaching an inbox EPUB to an existing audiobook.',
    ],
  },
  {
    version: '1.94.13',
    date: '2026-12-30',
    title: 'Ebook Reader TOC, Settings Persistence & Dismiss Tap Fix',
    changes: [
      'Synthesize Table of Contents from EPUB spine sections when an EPUB ships with a missing or single-entry stub NCX/TOC, and auto-scroll the active chapter into view.',
      'Persist Ebook Reader settings to local storage, account preferences, and server-to-server sync.',
      'Prevent tapping outside Reader Settings or Table of Contents from leaking through as a page turn or chrome toggle.',
    ],
  },
  {
    version: '1.94.12',
    date: '2026-12-30',
    title: 'Adaptive Whisper alignment estimates',
    changes: [
      "Replace hardcoded Whisper ebook alignment time estimates with hardware-adaptive estimates learned from past completed jobs per (mode, model) and scaled to each book's audio duration",
      'Hide alignment time estimates until at least one job completes for that mode/model and automatically reset benchmarks if the Whisper backend URL changes',
    ],
  },
  {
    version: '1.94.11',
    date: '2026-12-30',
    title: 'Fix Manage Menu Initial Scroll Position',
    changes: [
      'Fixed scrollable dropdown menus (including the Manage menu) starting slightly scrolled down on first open when initial focus landed on the overflowing menu list.',
    ],
  },
  {
    version: '1.94.10',
    date: '2026-12-30',
    title: 'Ebook Follow Audio toast feedback',
    changes: [
      'Show an explanatory toast notification when toggling Follow Audio on or off in the ebook reader toolbar.',
    ],
  },
  {
    version: '1.94.9',
    date: '2026-12-30',
    title: 'EPUB Reader Top Header Spacing',
    changes: ['Prevent the EPUB reader overlay header from overlapping the first line of text'],
  },
  {
    version: '1.94.8',
    date: '2026-12-30',
    title: 'EPUB Reader Layout & Highlight Timing',
    changes: [
      'Overlay EPUB reader header, sync banner, and bottom toolbar over a fixed-height viewport so toggling fullscreen never reflows text or loses your reading place',
      'Reduce EPUB read-along highlight lag using requestAnimationFrame sync, a rate-scaled visual lead, and cached section text indexing',
    ],
  },
  {
    version: '1.94.7',
    date: '2026-12-30',
    title: 'Declutter Book Detail Hero Controls',
    changes: [
      'Moved Download, Add to Collection, and admin Companion Ebook actions (Attach/Replace, Align, Remove) into the top-right book menu, making the menu available to all users with admin-only sections gated.',
      'Kept the Book Detail hero focused on Play/Resume, Read (with Read-Along sparkle indicator), progress controls, and active download progress, with an offline-downloaded indicator in the page header.',
    ],
  },
  {
    version: '1.94.6',
    date: '2026-12-29',
    title: 'Canonical companion EPUB filenames',
    changes: [
      'Automatically name uploaded companion EPUBs to match the audiobook filename (single-file books) or book folder name (multi-track books)',
      'Keep library-stored companion EPUB filenames synced when Library Organizer moves or renames a book',
    ],
  },
  {
    version: '1.94.5',
    date: '2026-12-29',
    title: 'Fix companion EPUB & alignment sidecar saving for single-M4B folder books',
    changes: [
      'Save uploaded companion EPUBs and generated alignment.json sidecars directly into the book folder for single-M4B folder books (instead of falling back to DATA_DIR/ebooks/)',
      'Remove sidecar alignment.json alongside DATA_DIR cache when deleting an alignment',
    ],
  },
  {
    version: '1.94.4',
    date: '2026-12-29',
    title: 'Ebook Reader Page Numbers',
    changes: [
      'Added chapter and whole-book page numbers to the EPUB reader chrome',
      'Added a theme-matched subtle reading footer that stays visible when chrome is hidden and cycles display modes on tap',
    ],
  },
  {
    version: '1.94.3',
    date: '2026-12-29',
    title: 'Ebook Reader Swipe Physics',
    changes: [
      'Added velocity-smoothed horizontal swipe physics with critically damped spring page-turn settling and axis locking in paginated EPUB mode',
      'Enabled smooth animated page turns and added left/right edge tap zones for one-handed page turning',
    ],
  },
  {
    version: '1.94.2',
    date: '2026-12-29',
    title: 'Ebook Reader Double-Tap Audio Sync',
    changes: [
      'Require double-tap on sentences in the ebook reader to sync audio position, preventing accidental single-tap jumps while preserving single-tap chrome toggle and native text selection.',
    ],
  },
  {
    version: '1.94.1',
    date: '2026-12-29',
    title: 'Compact Task Toast Metrics',
    changes: [
      'Make expanded task toast metric cards (Items, Books, Tracks, Files, Transfer, Convert) render on a single compact line across all toast types',
    ],
  },
  {
    version: '1.94.0',
    date: '2026-12-29',
    title: 'Whisper Forced Alignment & Immersion Reading',
    changes: [
      'Add background Whisper forced-alignment job (align_ebook) with live chunk-by-chunk progress in Tasks',
      'Add live sentence-level Read-Along highlighting, automatic page turns, and tap-any-sentence-to-seek in the EPUB reader',
      'Cache alignment maps offline in Web PWA (IndexedDB v4) and add admin Align button on book detail pages',
    ],
  },
  {
    version: '1.93.0',
    date: '2026-12-29',
    title: 'Companion EPUB Reader & Coarse Audio Sync',
    changes: [
      'Auto-discover companion .epub files in book folders and let admins attach, replace, or remove EPUBs from book detail pages',
      'Add built-in foliate-js EPUB reader with theme inheritance, typography/layout settings, offline Web PWA caching, and chapter/percentage coarse sync with audio playback',
      'Add server-to-server sync support for ebook reading progress and reader settings',
    ],
  },
  {
    version: '1.92.0',
    date: '2026-12-29',
    title: 'Series-Aware Smart Collections',
    changes: [
      "Added 'One per series (next unread only)' option for Smart Collections so recommendation shelves surface at most one book per series and require all earlier books to be in your library and finished.",
      "Enabled 'One per series (next unread only)' by default on the Highly Rated & Unread smart collection template.",
    ],
  },
  {
    version: '1.91.0',
    date: '2026-12-29',
    title: 'Smart & Dynamic Collections',
    changes: [
      'Added rule-based Smart Collections that auto-update as your library and listening progress change, with Match ALL/ANY rules, multi-value metadata pickers, custom sorting, and optional limits.',
      "Added one-click starter templates, live match count & cover previews while building rules, dynamic per-viewer shared smart collections, server-to-server sync support, and a 'Save as Smart Collection' shortcut from Library filters.",
    ],
  },
  {
    version: '1.90.3',
    date: '2026-12-29',
    title: 'Allow Save on Cancel-less Forms',
    changes: [
      'Kept Save and Apply buttons enabled on forms without a Cancel button even when no data has changed.',
    ],
  },
  {
    version: '1.90.2',
    date: '2026-12-29',
    title: 'Disable Unchanged Save Buttons',
    changes: [
      'Disabled Save and Apply buttons across edit forms, modals, and custom numeric settings until changes are made.',
    ],
  },
  {
    version: '1.90.1',
    date: '2026-12-29',
    title: 'Smart Routing Rules Modal Polish',
    changes: [
      'Disabled Save Rules button in Smart Routing Rules modal until there are changes.',
      'Prevented Smart Routing Rules modal from closing on outside backdrop clicks.',
    ],
  },
  {
    version: '1.90.0',
    date: '2026-12-29',
    title: 'Site-Wide Sidecar Controls',
    changes: [
      'Added separate site-wide toggles in Admin → Libraries to enable or disable writing metadata.json and cover image sidecars across all server operations (synced via server-to-server sync).',
      'Removed the redundant Write metadata.json & cover sidecar on import option from Inbox settings and confirmation modal.',
    ],
  },
  {
    version: '1.89.0',
    date: '2026-12-29',
    title: 'Shared Smart Routing Rules',
    changes: [
      'Extracted Smart Routing Rules into a reusable editor shared by Inbox settings and Add New.',
      'Added a Routing Rules modal trigger to the Add New page header that refreshes auto-library suggestions on save.',
    ],
  },
  {
    version: '1.88.7',
    date: '2026-12-29',
    title: 'Compact Mobile Detail Header Actions',
    changes: [
      'Make tracked and missing book detail page header action buttons icon-only on mobile viewports so the back link stays on one line',
    ],
  },
  {
    version: '1.88.6',
    date: '2026-12-29',
    title: 'Release Date Picker',
    changes: [
      'Switched the manual Track Book and tracked book edit Release Date fields to use the native date picker.',
    ],
  },
  {
    version: '1.88.5',
    date: '2026-12-29',
    title: 'GPU Whisper model recommendations',
    changes: [
      'Recommended and defaulted to whisper-large-v3-turbo for AMD/Intel Vulkan GPUs and faster-whisper-large-v3 for NVIDIA CUDA GPUs while keeping small as the CPU default.',
    ],
  },
  {
    version: '1.88.4',
    date: '2026-12-29',
    title: 'Audio Identification Explicit Save',
    changes: [
      'Made Audio Identification settings explicit-save only: toggles, dropdowns, sliders, and API key changes now stage unsaved edits until Save Settings is clicked, with dirty-state tracking and an Unsaved changes indicator.',
    ],
  },
  {
    version: '1.88.3',
    date: '2026-12-29',
    title: 'Prevent Browser Login Autofill in Search & API Keys',
    changes: [
      'Isolated the global search bar in its own search form with autocomplete disabled and opted Audio Identification and Hardcover API key inputs out of saved-login autofill so switching to Gemini API no longer fills the search bar or API key with saved credentials.',
    ],
  },
  {
    version: '1.88.2',
    date: '2026-12-29',
    title: 'Audio Identification Panel Title',
    changes: [
      'Renamed the Admin → Integrations panel from "Audio Intro Identification" to "Audio Identification"',
    ],
  },
  {
    version: '1.88.1',
    date: '2026-12-29',
    title: 'Audio Identify Compute Device Labels',
    changes: [
      'Simplified the CPU and Vulkan option labels in the Audio Intro Identification Compute Device selector',
    ],
  },
  {
    version: '1.88.0',
    date: '2026-12-29',
    title: 'Whisper Docker Controls in Admin Settings',
    changes: [
      'Added live status indicators and Start/Stop controls for the local CPU, NVIDIA CUDA, and AMD/Intel Vulkan Whisper Docker containers under Admin → Integrations → Audio Intro Identification',
      'Added a hardened docker-socket-proxy sidecar across Compose files so container start/stop actions work without mounting /var/run/docker.sock into the API container',
    ],
  },
  {
    version: '1.87.7',
    date: '2026-12-29',
    title: 'Keep manual search strictly scoped to entered fields',
    changes: [
      "Stop falling back to the book's saved ISBN during manual Auto metadata searches when no title, author, series, or ISBN was provided.",
    ],
  },
  {
    version: '1.87.6',
    date: '2026-12-29',
    title: 'Fix empty keyword search banner',
    changes: [
      'Avoid showing an empty \'Broadened to Audible keyword search for ""\' banner on direct series searches, and include series, narrator, and publisher in fallback search notes.',
    ],
  },
  {
    version: '1.87.5',
    date: '2026-12-29',
    title: 'Fix Slow Mobile Scrolling on Match Page',
    changes: [
      'Scoped scroll-driven header CSS variables directly to header elements instead of document.documentElement, eliminating full-document style recalculations during mobile scrolling',
      'Downsized remote Amazon/Audible cover thumbnails in match result lists to 300px while keeping full-resolution artwork for comparison and apply',
    ],
  },
  {
    version: '1.87.4',
    date: '2026-12-29',
    title: 'Include Series in metadata searches',
    changes: [
      'Include Series and Number in manual and Search selected metadata queries via Audible keywords (with clean fallbacks) and external provider queries.',
    ],
  },
  {
    version: '1.87.3',
    date: '2026-12-29',
    title: 'Hide redundant query mode badge',
    changes: [
      'Remove the redundant query mode badge next to provider names in Provider queries sent since the exact query parameters are already displayed below.',
    ],
  },
  {
    version: '1.87.2',
    date: '2026-12-29',
    title: 'Collapsible Identify from Audio Panel',
    changes: [
      'Styled Identify from Audio as a full-width collapsible card matching Provider queries sent, with chevron expand/collapse and cached results preserved across toggles.',
    ],
  },
  {
    version: '1.87.1',
    date: '2026-12-29',
    title: 'Audio Identify Search Selected Fix',
    changes: [
      'Fixed Search selected in Book Match and Inbox Match to send only the checked detected audio fields instead of falling back to existing form values',
      'Simplified the Provider queries sent header by removing the request count badge and provider list summary to the right of the label',
      'Fixed Book Match result cards briefly flashing misaligned in a horizontal flex row during searches when multiple results shared the same ASIN across providers/regions',
    ],
  },
  {
    version: '1.87.0',
    date: '2026-12-29',
    title: 'Provider Search Query Inspector',
    changes: [
      "Add a collapsed-by-default 'Provider queries sent' section above metadata match search results showing exact provider names, parameters, sanitized URLs, and result counts for both library books and Inbox items.",
    ],
  },
  {
    version: '1.86.4',
    date: '2026-12-29',
    title: 'Android pull-to-refresh on form pages',
    changes: [
      'Allow Android pull-to-refresh when swiping down over unfocused form inputs, textareas, and selects (such as the Match Metadata page), while still ignoring focused fields, sliders, and open popups.',
    ],
  },
  {
    version: '1.86.3',
    date: '2026-12-29',
    title: 'Audio Identify Apply & Search Selected Improvements',
    changes: [
      'Fixed unstyled toast notification when applying detected audio fields in Library Match and Inbox Manual Match modals',
      'Close the match modal automatically after applying selected audio fields',
      'Replaced Search with detected details with a Search selected button to search metadata providers using only the checked detected audio fields',
      'Removed the Suggestions section from the Library Match modal',
      'Matched bold and heading description text color in the Current column of the match comparison table to the column muted tone',
      'Converted the single-book Match Metadata modal into its own dedicated page (/books/:id/match) with sticky PageHeader and Android/browser Back navigation from match comparison back to search results',
    ],
  },
  {
    version: '1.86.2',
    date: '2026-12-29',
    title: 'Audio Identify Metadata Diff Highlights',
    changes: [
      'Color-coded detected audio metadata rows by comparison against current metadata (green New, yellow Differs with current value preview, neutral Same)',
    ],
  },
  {
    version: '1.86.1',
    date: '2026-12-29',
    title: 'Whisper Narrator Truncation Fix',
    changes: [
      'Enable --split-on-word on whisper-vulkan so whisper.cpp no longer splits words across segment line breaks',
      'Repair mid-word whisper.cpp line breaks in both server and web transcript parsers so already-saved transcripts detect full narrator names',
    ],
  },
  {
    version: '1.86.0',
    date: '2026-12-29',
    title: 'Editable Publisher Field in Metadata Match Modals',
    changes: [
      'Added an editable Publisher field to the Book Match and Inbox Manual Match modals, wired into Audible metadata search, Audio Identify autofill, and Inbox match save.',
    ],
  },
  {
    version: '1.85.3',
    date: '2026-12-29',
    title: 'Neutral Audio Identify Field Rows',
    changes: [
      'Removed per-field color highlights from detected audio metadata rows so all fields use a uniform neutral style',
    ],
  },
  {
    version: '1.85.2',
    date: '2026-12-29',
    title: 'Selectable Audio-Detected Metadata Checklist',
    changes: [
      "Replaced the Audio Transcript card and 'Keep detected narrator & publisher' toggle with a vertical per-field checklist inside the Detected from audio panel (Author under Title, unchecked by default) and an Apply selected button in both Library Match and Inbox Manual Match modals",
    ],
  },
  {
    version: '1.85.1',
    date: '2026-12-29',
    title: 'Prevent False Logouts During Outages',
    changes: [
      'Made inbox path validation asynchronous with bounded probe timeouts and cache-first lookups so stalled network mounts cannot freeze API requests',
      'Raised default REFRESH_GRACE_SEC to 60s, anchored grace windows at commit time, and skipped token rotation for already-aborted refresh requests',
      'Added cross-tab refresh deduplication via Web Locks and aligned web auth refresh timeout to 15s',
    ],
  },
  {
    version: '1.85.0',
    date: '2026-12-29',
    title: 'Add GPU-accelerated local Whisper profiles',
    changes: [
      'Added opt-in NVIDIA CUDA (whisper-nvidia) and AMD/Intel Vulkan (whisper-vulkan) Docker Compose profiles for local Audio Intro Identification',
      'Added a Compute Device selector (CPU, NVIDIA GPU — CUDA, AMD/Intel GPU & iGPU — Vulkan) in Admin → Integrations → Audio Intro Identification so admins can switch between local Whisper backends without URL edits',
    ],
  },
  {
    version: '1.84.6',
    date: '2026-12-28',
    title: 'Force Path Fallback Off in Production',
    changes: [
      'Enforced scanUsePathFallback=false whenever NODE_ENV=production regardless of stored app_settings.',
    ],
  },
  {
    version: '1.84.5',
    date: '2026-12-28',
    title: 'Disable Path Fallback by Default',
    changes: [
      'Defaulted library scan folder/filename metadata fallback to off and restricted the Scan Metadata Options panel in Admin → Libraries to dev environments.',
    ],
  },
  {
    version: '1.84.4',
    date: '2026-12-28',
    title: 'Simplify Scan Metadata Options Copy',
    changes: [
      'Removed redundant follow-up note under the Infer missing metadata from folder & file names setting in Admin → Libraries.',
    ],
  },
  {
    version: '1.84.3',
    date: '2026-12-28',
    title: 'Global Scan Metadata Options',
    changes: [
      'Moved Scan Metadata Options (Infer missing metadata from folder & file names) from per-library settings to a global Admin → Libraries setting',
      'Wired global scan path fallback setting into library scans, single-book rescans, and server-to-server sync',
    ],
  },
  {
    version: '1.84.2',
    date: '2026-12-28',
    title: 'Fix sync re-enabling custom library organization',
    changes: [
      'Prevent merge-mode server-to-server sync from overwriting a cleared library organization override with an older peer config',
    ],
  },
  {
    version: '1.84.1',
    date: '2026-12-28',
    title: 'Inbox Card Action Layout',
    changes: [
      'Place Inbox audio preview play controls on their own line above Match, File tags, Links, and Delete buttons',
    ],
  },
  {
    version: '1.84.0',
    date: '2026-12-28',
    title: 'Inbox embedded metadata viewer',
    changes: [
      'Added a File tags viewer modal in the Inbox showing embedded vs. staged metadata diffs, on-demand raw file tags, codec/chapter details, and one-click reset to file tags.',
    ],
  },
  {
    version: '1.83.1',
    date: '2026-12-28',
    title: 'Ignore technical tags in curly-brace narrator parser',
    changes: [
      'Avoid treating file sizes, bitrates, and durations in {braces} (e.g. {8.9mb}) as narrator names during Inbox and library path parsing.',
    ],
  },
  {
    version: '1.83.0',
    date: '2026-12-28',
    title: '17-Language Localization Pack (Tiers 1–3)',
    changes: [
      'Added lazy-loaded Web translations for German, French, Brazilian Portuguese, Italian, Dutch, Polish, Japanese, Simplified Chinese, Russian, Korean, Swedish, Norwegian Bokmål, Danish, Arabic (RTL), and Hebrew (RTL).',
      'Updated Settings → Display language picker to display native language names (endonyms).',
    ],
  },
  {
    version: '1.82.4',
    date: '2026-12-28',
    title: 'Listener Flow Localization Polish',
    changes: [
      'Localized BookmarksModal and BookHeroSection primary playback controls for English and Spanish.',
    ],
  },
  {
    version: '1.82.3',
    date: '2026-12-28',
    title: 'Inbox & Book Metadata Localization',
    changes: [
      'Localized BookMetadataGrid field labels and InboxPage header and toolbar actions for English and Spanish.',
    ],
  },
  {
    version: '1.82.2',
    date: '2026-12-28',
    title: 'Expanded Web Localization Copy',
    changes: [
      'Localized AuthScreen, GlobalSearchBar, HomePage shelves, DownloadsPage filters, BookDescriptionAccordion, and SettingsPage Display/Devices/Password sections.',
    ],
  },
  {
    version: '1.82.1',
    date: '2026-12-28',
    title: 'Inbox potential conflict links',
    changes: [
      'Add clickable links in Inbox potential conflict warnings to jump directly to the conflicting book or inbox item',
    ],
  },
  {
    version: '1.82.0',
    date: '2026-12-28',
    title: 'Interface Localization Foundation (English & Spanish)',
    changes: [
      'Added i18next localization framework with English, lazy-loaded Spanish, and a dev-only Pseudo-locale QA mode.',
      'Added synced Interface Language preference in Settings → Display with locale-aware sorting, date formatting, and server-to-server sync.',
    ],
  },
  {
    version: '1.81.5',
    date: '2026-12-28',
    title: 'Always Save Sidecar metadata.json',
    changes: [
      'Removed the optional sidecar metadata.json checkbox from metadata edit, match, batch, and inspector modals so metadata.json is always written automatically.',
    ],
  },
  {
    version: '1.81.4',
    date: '2026-12-28',
    title: 'Linkable Inbox Destination Conflicts',
    changes: [
      'Inbox destination conflict banners now link directly to the conflicting library book (with library name) or jump to the conflicting item in the current Inbox batch.',
    ],
  },
  {
    version: '1.81.3',
    date: '2026-12-28',
    title: 'Inbox multi-book short stories split',
    changes: [
      'Auto-split folders of distinct year-prefixed audio files (such as Short Stories) into separate books on scan',
      'Detect shorter multi-book folders with distinct embedded album tags and expose a manual Split button on multi-track Inbox folder cards',
    ],
  },
  {
    version: '1.81.2',
    date: '2026-12-28',
    title: 'Inbox import confirmation modal',
    changes: [
      'Added a confirmation modal before starting an Inbox import so you can review selected books, target libraries, and possible duplicates first.',
    ],
  },
  {
    version: '1.81.1',
    date: '2026-12-28',
    title: 'Inbox header delete action',
    changes: [
      'Moved the Inbox bulk Delete Selected button into the sticky page header so it stays accessible while scrolling whenever items are selected.',
    ],
  },
  {
    version: '1.81.0',
    date: '2026-12-28',
    title: 'Seek Bar Skip Pill',
    changes: [
      'Added a YouTube-style skip delta pill (+15, -15, +45, -5m) directly on the player seek bar thumb when rewinding or fast-forwarding, with net accumulation across rapid skips.',
    ],
  },
  {
    version: '1.80.21',
    date: '2026-12-28',
    title: 'Hide Tasks Popover Scrollbar',
    changes: [
      'Switched the Tasks popover scroll container to .no-scrollbar so it relies cleanly on the top/bottom fade gradients and bottom chevron cue.',
    ],
  },
  {
    version: '1.80.20',
    date: '2026-12-28',
    title: 'Scroll Hints in Tasks Popover',
    changes: [
      'Added the ScrollableMenuArea top/bottom fade gradient and bottom chevron cue to the Tasks popover (BatchJobToast).',
    ],
  },
  {
    version: '1.80.19',
    date: '2026-12-28',
    title: 'Scroll Hints for All Floating Menus',
    changes: [
      'Extended the top/bottom fade gradient and bottom chevron scroll cue to all remaining floating menus, pickers, and popovers (Library Switcher, External Links, Preset Swatch Picker, Player popovers, Info popovers, and row action menus).',
    ],
  },
  {
    version: '1.80.18',
    date: '2026-12-28',
    title: 'Fix Android batch ZIP downloads',
    changes: [
      'Fixed batch audiobook ZIP downloads failing on Android WebView by adding short-lived user-bound download tickets and GET streaming support for DownloadManager',
    ],
  },
  {
    version: '1.80.17',
    date: '2026-12-28',
    title: 'Scrollable Floating Menu Hints',
    changes: [
      'Added theme-aware top and bottom fade gradients with a subtle bottom chevron cue to scrollable Manage, Filter, Sort, Select, View, and Account menus so overflowing items are clearly discoverable on mobile and desktop.',
    ],
  },
  {
    version: '1.80.16',
    date: '2026-12-28',
    title: 'Inbox Folder Grouping',
    changes: [
      'Keep folder-backed books in their own folder group in Inbox Folder mode while still grouping loose audio files by parent folder.',
    ],
  },
  {
    version: '1.80.15',
    date: '2026-12-28',
    title: 'Drag-and-Drop Series Ordering',
    changes: [
      'Added drag-and-drop (pointer, touch, and keyboard) reordering for book series in the Book Details Edit Metadata modal so you can easily choose which series is primary.',
    ],
  },
  {
    version: '1.80.14',
    date: '2026-12-28',
    title: 'Book Detail Edit Metadata Modal',
    changes: [
      'Open the book detail page metadata editor in a modal dialog instead of inline on the page',
    ],
  },
  {
    version: '1.80.13',
    date: '2026-12-28',
    title: 'Complete Activity History Coverage',
    changes: [
      'Record collections, user ratings, catalog entity edits (authors, narrators, series), tracked books, missing-book monitoring, and per-book Hardcover actions in History.',
      'Fix History misclassifications and duplicates for organize previews, book file deletes, backup create/restore, scheduled tasks, and SSO providers.',
    ],
  },
  {
    version: '1.80.12',
    date: '2026-12-27',
    title: 'Remove Menu Scroll-Fade Masks',
    changes: [
      'Removed the top and bottom scroll-fade mask from all floating menus, popovers, and selects so menu edges stay crisp when scrolling.',
    ],
  },
  {
    version: '1.80.11',
    date: '2026-12-27',
    title: 'Clickable File Metadata check',
    changes: [
      "Make the 'Not checked' File Metadata status on book detail pages clickable to inspect and update embedded audio tags on demand.",
    ],
  },
  {
    version: '1.80.10',
    date: '2026-12-27',
    title: 'Prioritize Existing Series in Library Auto-Selection',
    changes: [
      'Match existing and tracked series before custom routing rules when auto-selecting a target library in Inbox and Add New',
    ],
  },
  {
    version: '1.80.9',
    date: '2026-12-27',
    title: 'Hide Links label on mobile',
    changes: [
      'Hide the "Links" text label on the Inbox external links menu button on mobile screens while keeping the icon and dropdown chevron',
    ],
  },
  {
    version: '1.80.8',
    date: '2026-12-27',
    title: 'Remove manual Sync Sidecars action',
    changes: [
      'Removed the manual Sync metadata.json Sidecars library action and batch job (automatic sidecar syncing remains active)',
    ],
  },
  {
    version: '1.80.7',
    date: '2026-12-27',
    title: 'Add body padding to Default Folder & File Organization panel',
    changes: [
      'Added bodyClassName="p-4" to the SettingsPanel in ServerOrganizationSettingsSection so content aligns with other Admin panels.',
    ],
  },
  {
    version: '1.80.6',
    date: '2026-12-27',
    title: 'Flatten Default Folder & File Organization panel',
    changes: [
      'Removed the nested collapsible panel inside Default Folder & File Organization in Admin → Libraries.',
    ],
  },
  {
    version: '1.80.5',
    date: '2026-12-27',
    title: 'Simplify organization UI to Naming Template',
    changes: [
      'Removed the Presets / Custom Templates tab switcher in LibraryOrganizationSchemaSection so Naming Template fields are shown directly.',
    ],
  },
  {
    version: '1.80.4',
    date: '2026-12-27',
    title: 'Remove redundant Live Preview in organization settings',
    changes: [
      'Removed the separate Live Preview block from LibraryOrganizationSchemaSection now that each template field displays its own inline Result and Dramatized preview.',
    ],
  },
  {
    version: '1.80.3',
    date: '2026-12-27',
    title: 'Show dramatized result preview per organization template',
    changes: [
      'Added a live Dramatized result line beneath each custom folder and audio file template field whenever {edition} changes the rendered output.',
    ],
  },
  {
    version: '1.80.2',
    date: '2026-12-27',
    title: 'Explicit variables in audio file naming templates',
    changes: [
      'Replaced {parent_folder} in default and preset audio file naming templates with explicit variables (e.g. [{series} {book_number}][ - {distinct_title}][ ({edition})]) so folder and audio filename rules are clearly separated.',
    ],
  },
  {
    version: '1.80.1',
    date: '2026-12-27',
    title: 'Explicit {edition} in default organization templates',
    changes: [
      'Included [ ({edition})] in the built-in default and preset organization templates (series folder for series books, book folder for standalones) and removed silent (Dramatized) folder auto-appending.',
    ],
  },
  {
    version: '1.80.0',
    date: '2026-12-27',
    title: 'Server-level default file organization',
    changes: [
      'Added Default Folder & File Organization settings in Admin → Libraries so all libraries inherit one shared schema by default, with an optional per-library override toggle in Edit Library.',
      'Added {edition} file-template token chips and a live Dramatized Edition preview example in organization settings.',
    ],
  },
  {
    version: '1.79.5',
    date: '2026-12-27',
    title: 'Virtualize standalone missing books grid in AuthorMissingBooksSection',
    changes: [
      'Use useWindowVirtualizer for the standalone missing books grid on Author and Narrator detail pages',
    ],
  },
  {
    version: '1.79.4',
    date: '2026-12-27',
    title:
      'Clean up optional JSON route parsing, ABS Zod validation, and web SortableList/virtualizer',
    changes: [
      "Use c.req.valid('json') across 7 tolerateOptionalJsonBody routes and shared Zod body parsing in /abs compat routes",
      'Add SortableList drag-and-drop to AutoMatchSettingsSection and useWindowVirtualizer to BookLibraryFilesAccordion',
    ],
  },
  {
    version: '1.79.3',
    date: '2026-12-27',
    title:
      'Complete TanStack Query migration for remaining admin, settings, and book-files fetches',
    changes: [
      'Migrate useBookDetailFiles, BackupsTab, SsoSettingsSection, AndroidClientsCard, GoogleBooksSettingsSection, AudioIdentifySettingsSection, and AutoSyncPanel to useAppQuery',
    ],
  },
  {
    version: '1.79.2',
    date: '2026-12-27',
    title: 'Migrate remaining paginated lists and settings fetches to TanStack Query',
    changes: [
      'Migrate SessionsTab, BookHistoryModal, and InboxHistorySection offset pagination to useAppInfiniteQuery',
      'Migrate AddToCollectionModal, AutoMatchSettingsSection, YearInReviewSection, and RecycleBinSection to useAppQuery with shared cache keys and race-condition protection',
    ],
  },
  {
    version: '1.79.1',
    date: '2026-12-27',
    title: 'Library adoption cleanup for server probing, OpenAPI schemas, and web UI primitives',
    changes: [
      'Use fast in-process MP3 probing across inbox scan, split, and recycle bin previews',
      'Align inbox cover, author role normalization, and book detail routes with OpenAPI Zod validation and typed Drizzle queries',
      'Migrate remaining custom switch, radio groups, reload diagnostic toasts, and mobile player controls to Base UI and Sonner',
    ],
  },
  {
    version: '1.79.0',
    date: '2026-12-27',
    title: 'First-class Dramatized edition field',
    changes: [
      'Replaced the dramatized-in-series Auto Match workaround with a first-class dramatized field on books, automatic startup migration for legacy (Dramatized) series, and Dramatized badges across cards and book details.',
      'Added All / Standard / Dramatized edition filtering and per-edition Audible Missing Books checks on Series pages, plus automatic (Dramatized) folder disambiguation and {edition} token support in the Library Organizer.',
    ],
  },
  {
    version: '1.78.5',
    date: '2026-12-27',
    title: 'Match Metadata Modal',
    changes: [
      'Moved the book detail Match Metadata workflow from an inline page panel into a modal dialog with mobile and Android safe-area support.',
    ],
  },
  {
    version: '1.78.4',
    date: '2026-12-27',
    title: 'Sync Auto metadata provider dropdown with Integration settings',
    changes: [
      'Quick Match and Book Match metadata provider dropdowns now display the configured Auto provider order from Integration settings instead of the hardcoded default list.',
    ],
  },
  {
    version: '1.78.3',
    date: '2026-12-27',
    title: 'Recycle Bin Undo Toast UX',
    changes: [
      "Show a neutral disabled 'Unavailable' state and a feedback toast when undoing a Recycle Bin delete whose items were already restored or permanently deleted, and proactively mark completed library delete batches as unavailable after subsequent Recycle Bin jobs consume them.",
    ],
  },
  {
    version: '1.78.2',
    date: '2026-12-27',
    title: 'Faster Batch Quick Match',
    changes: [
      'Process up to 3 books concurrently during Batch Quick Match with a shared Audible rate-limit cooldown gate and live active-book status.',
    ],
  },
  {
    version: '1.78.1',
    date: '2026-12-27',
    title: 'Per-Slider Reset in Auto Match Settings',
    changes: [
      'Replaced the panel-wide Reset to Defaults button in Auto Match Providers & Rules with individual Reset buttons for the Quick Match acceptance floor and Confident match threshold sliders.',
    ],
  },
  {
    version: '1.78.0',
    date: '2026-12-27',
    title: 'Clickable Matched Provider Links',
    changes: [
      "Link the matched provider name on the Book Detail page directly to the provider's web page for that book, with a separate clock toggle for the match timestamp",
      'Persist matchedSourceUrl across manual match, quick match, Inbox imports, metadata.json sidecars, and server-to-server sync, with Audible ASIN and Hardcover mapping fallbacks for existing matches',
    ],
  },
  {
    version: '1.77.7',
    date: '2026-12-27',
    title: 'Center book detail layout',
    changes: [
      'Constrained the book detail page header and content to a centered max-w-6xl container.',
    ],
  },
  {
    version: '1.77.6',
    date: '2026-12-27',
    title: 'Infinite Scroll Migration',
    changes: [
      'Replaced Prev/Next pagination on Organize Files, Admin Recycle Bin, and Stats Sessions with virtualized infinite scrolling',
      'Added scroll-triggered auto-loading to Admin Import History, Book Change History, and Book Customer Reviews',
    ],
  },
  {
    version: '1.77.5',
    date: '2026-12-27',
    title: 'Inbox Links Button Label Fix',
    changes: [
      'Fixed the Links button label disappearing on desktop Inbox cards when starting audio preview playback.',
    ],
  },
  {
    version: '1.77.4',
    date: '2026-12-27',
    title: 'Recycle Bin Header Layout',
    changes: [
      'Aligned Recycle Bin source filter, auto-purge selector, and action buttons into a uniform-height toolbar row.',
    ],
  },
  {
    version: '1.77.3',
    date: '2026-12-27',
    title: 'Standardize page widths and header alignment',
    changes: [
      'Standardized all non-browse pages (Inbox, History, Stats, Downloads, Settings, Admin, Themes, Changelog, Notes, Issues, Organize Files, Convert Audio, Libraries, Add Series, and Missing details) to a consistent centered max-w-6xl layout while keeping media browse grids full-width',
      'Added optional innerClassName to PageHeader so sticky bars stay full-bleed while aligning page titles and top-right controls with centered page content',
    ],
  },
  {
    version: '1.77.2',
    date: '2026-12-27',
    title: 'Clean up Audible review formatting',
    changes: [
      'Parse legacy Audible Q&A JSON review bodies into readable sections and skip unanswered prompts',
      'Strip HTML-encoded line breaks and tags (such as <br/>) from Audible review text and titles',
    ],
  },
  {
    version: '1.77.1',
    date: '2026-12-27',
    title: 'Inbox page layout centering',
    changes: [
      'Centered the Inbox page within a max-w-6xl container so action controls stay closer to book metadata on wide screens',
    ],
  },
  {
    version: '1.77.0',
    date: '2026-12-27',
    title: 'Adjustable Review Font Size',
    changes: [
      'Added A−/A+ text size controls (S, M, L, XL) to the Customer Reviews modal with local persistence.',
    ],
  },
  {
    version: '1.76.3',
    date: '2026-12-27',
    title: 'Constrain Home hero width on desktop',
    changes: [
      'Capped the Home hero card and paired Hero + Listening Pulse row widths on wide desktop screens so metric tiles and actions stay compact and balanced instead of stretching edge-to-edge.',
    ],
  },
  {
    version: '1.76.2',
    date: '2026-12-27',
    title: 'Return to Previous Page After Deleting a Series',
    changes: [
      'Deleting a series from the Series Detail Manage menu now returns to the previous page instead of always navigating back to the Library page (falling back to the Library series list when opened directly).',
    ],
  },
  {
    version: '1.76.1',
    date: '2026-12-27',
    title: 'Author detail layout & biography accordion',
    changes: [
      'Moved the library scope toggle, sort direction, and summary bar directly above the book covers on Author Detail pages',
      'Collapsed the author biography into a Book Detail-style accordion (closed by default)',
    ],
  },
  {
    version: '1.76.0',
    date: '2026-12-27',
    title: 'Recycle Bin batch restore & toast Undo',
    changes: [
      'Group multi-item library and Inbox batch deletes into collapsible Recycle Bin batch cards with one-click Restore All and Delete All',
      'Add an Undo button to completed recycle-bin delete notifications and task cards to restore the whole batch immediately',
    ],
  },
  {
    version: '1.75.2',
    date: '2026-12-27',
    title: 'Speed Up Dev Page Reloads',
    changes: [
      'Stopped Vite dev server from restarting twice on version bumps and added hot-file warmup',
      'Skipped speculative route preloading and eager React Query Devtools loading during dev startup',
    ],
  },
  {
    version: '1.75.1',
    date: '2026-12-27',
    title: 'Improve Audio Transcript Outro Parsing',
    changes: [
      'Strip spoken outro and intro lead-in phrases (such as "We hope you\'ve enjoyed") from audio-identified titles',
      'Extract outro sign-off narrators ("This is <Narrator>") and production copyright publishers from Whisper transcripts',
    ],
  },
  {
    version: '1.75.0',
    date: '2026-12-27',
    title: 'Delete All Books from Author & Narrator Pages',
    changes: [
      'Added an admin-only Delete All Books option under Danger Zone in the Author and Narrator detail Manage dropdowns, opening the standard batch delete modal.',
    ],
  },
  {
    version: '1.74.1',
    date: '2026-12-27',
    title: 'Hide duplicate gap placeholders for tracked series books',
    changes: [
      'Fixed Series and Library missing-book views leaving behind synthetic Book #N gap placeholders when a tracked book already covers that sequence number.',
    ],
  },
  {
    version: '1.74.0',
    date: '2026-12-27',
    title: 'All Libraries Toggle on Narrator & Author Pages',
    changes: [
      'Added a persisted Current Library / All Libraries toggle to Narrator and Author detail pages when you have access to multiple libraries',
      'Displayed library badges on book cards and list rows when viewing a narrator or author across all libraries',
    ],
  },
  {
    version: '1.73.1',
    date: '2026-12-27',
    title: 'Fix Manage menu initial item highlight',
    changes: [
      'Prevent the first item (such as Download for Offline) from being auto-focused and highlighted when opening Manage and action dropdown menus, while keeping keyboard navigation intact.',
    ],
  },
  {
    version: '1.73.0',
    date: '2026-12-26',
    title: 'Narrator Discovery Providers & Persistence',
    changes: [
      'Added optional Hardcover narrator discovery (default off, remembered per user) in a detailed provider selection modal',
      'Persisted narrator discovery results in the database across refreshes with automatic reconciliation and server-to-server sync',
      'Renamed narrator discovery menu actions to generic Check for Books / Refresh Missing Books labels',
    ],
  },
  {
    version: '1.72.8',
    date: '2026-12-26',
    title: 'Bayesian Missing Books Rating Sort',
    changes: [
      'Updated Sort: Highest Rated in Missing & Upcoming discovery lists to use the same Bayesian weighted rating sort as the Library page',
    ],
  },
  {
    version: '1.72.6',
    date: '2026-12-26',
    title: 'Hardcover Merged Book Recovery',
    changes: [
      'Automatically recover when a saved Hardcover book ID has been merged or deleted by following canonical_id or re-matching auto-linked books, while protecting manual matches with an actionable relink prompt.',
    ],
  },
  {
    version: '1.72.5',
    date: '2026-12-26',
    title: 'Compact Completed Toasts & Expandable Result Details',
    changes: [
      'Replaced the tall completed ITEMS metric box in expanded task toasts with a single compact Completed · count / Duration summary bar.',
      'Allowed task result rows with structured details (like Identify from Audio) to expand inline while adding a direct arrow button on each row to jump straight to the book.',
    ],
  },
  {
    version: '1.72.4',
    date: '2026-12-26',
    title: 'Resilient Audio Identify Polling',
    changes: [
      'Retry transient timeout and network errors while polling background Identify from Audio jobs so the panel displays completed results instead of failing prematurely.',
    ],
  },
  {
    version: '1.72.3',
    date: '2026-12-26',
    title: 'Fix Truncated Identify from Audio Toast Text',
    changes: [
      'Wrapped long stage descriptions, audio byte progress, book titles, and filenames in expanded task toasts instead of cutting them off on mobile.',
      'Hid the duplicate summary telemetry line when a task card is expanded and labeled Identify from Audio byte progress as Audio / Clip progress.',
    ],
  },
  {
    version: '1.72.2',
    date: '2026-12-26',
    title: 'Fix Whisper transcript credit parsing',
    changes: [
      "Strip extracted series clauses (such as 'Book One of ...') from detected audio titles.",
      "Stop narrator and author extraction at structural headings (such as 'Act One', 'Part One', 'Chapter One') and unpunctuated story prose.",
    ],
  },
  {
    version: '1.72.1',
    date: '2026-12-26',
    title: 'Audio Identify Progress Toast & Placement',
    changes: [
      'Moved Identify from Audio below the file path card in the Book Detail Match Metadata panel.',
      'Run Identify from Audio as a cancellable background job with live progress, stages, clip info, and expandable credit details in the task toast.',
    ],
  },
  {
    version: '1.72.0',
    date: '2026-12-26',
    title: 'Manual Server Sync Progress Toast',
    changes: [
      'Manually initiated server-to-server syncs (saved and one-off) now stream live phase, asset transfer, and expandable Pull/Push breakdown details in the task toast tray with cancel support.',
    ],
  },
  {
    version: '1.71.17',
    date: '2026-12-26',
    title: 'Remove manual verify button from book match panel',
    changes: ["Removed the 'Mark as Manually Verified' button from the Book Match panel."],
  },
  {
    version: '1.71.16',
    date: '2026-12-26',
    title: 'Audio Identification Settings Scroll Fix',
    changes: [
      'Prevent the Audio Intro Identification settings panel from jumping when saving or testing while a status banner is visible',
    ],
  },
  {
    version: '1.71.15',
    date: '2026-12-26',
    title: 'Stability, player, offline sync, and server hardening',
    changes: [
      'Fixed multi-track timed sleep timer resetting on track boundaries and End-of-Chapter sleep timer honoring stop over auto-play next in series',
      'Fixed Android mobile preview playback controls, offline bookmark deletion/rename sync, standby bookmark return, and offline progress UI updates',
      'Fixed HTTPS IP-literal outbound TLS SNI errors, cross-folder trashed version restore, folder path swap updates, and server-to-server sync validation & delta chapter exports',
    ],
  },
  {
    version: '1.71.14',
    date: '2026-12-26',
    title: 'Subtle Delayed Top Header Scroll Scrim',
    changes: [
      'Delayed and softened the Liquid Glass top-edge header scrim so it stays invisible near the top of the page and fades in gradually over 120–320 px of scroll',
    ],
  },
  {
    version: '1.71.13',
    date: '2026-12-26',
    title: 'Cross-stack reliability, auth, playback & offline fixes',
    changes: [
      'Fix account switching refresh fallback/cookie clearing, ABS non-primary version progress, cross-folder recycled version moves, and large-query inProgress filtering',
      'Fix multi-track overall position in stats/progress/Hardcover, TRUST_PROXY CIDR enforcement, collection trackCount, and Gemini API key isolation',
      'Fix Android preview player visibility, standby bookmark jump, web end-of-chapter sleep timer, offline progress/bookmark sync, MediaSession play/pause, Narrators duplicates filter, and download byte counting',
    ],
  },
  {
    version: '1.71.12',
    date: '2026-12-26',
    title: 'ABS JSON validation & offline bookmark hardening',
    changes: [
      'Rejected JSON null and non-object bodies with HTTP 400 across remaining ABS auth, progress, and bookmark routes',
      'Guarded offline bookmark deletion sync for uncached books and handled detached IndexedDB cache update rejections',
      'Fixed the Series Tracker missing-books badge on the Library Stats tab to open the library missing-books filter instead of a dead /missing route',
    ],
  },
  {
    version: '1.71.11',
    date: '2026-12-26',
    title: 'Bookmarks, offline sync, audio versions & server stability fixes',
    changes: [
      'Fixed editing and deleting bookmarks on Book Detail when viewing a book that is not currently playing',
      'Fixed Service Worker background sync so stale server progress never overwrites newer offline playback progress',
      'Preserved active alternate audio versions across standby resume, detail bookmark jumps, and live metadata refreshes',
      'Synced native Android global auto-normalize and DRC defaults into React player state immediately',
      'Fixed unhandled promise rejections in Speaches Whisper auto-download and Hardcover shutdown sync, plus JSON null body validation on ABS playback routes',
    ],
  },
  {
    version: '1.71.10',
    date: '2026-12-26',
    title: 'Stability, Offline & Sync Fixes',
    changes: [
      'Fix playback completion, track-switch pause races, alternate-version playback, and offline download recovery',
      'Harden chapter/rescan safety, local Whisper auto-install, sync settings, and ABS proxy IP handling',
      'Fix floating search/popover clipping, PWA maskable icons, and Vite bundle/config ergonomics',
    ],
  },
  {
    version: '1.71.9',
    date: '2026-12-26',
    title: 'Prevent Background Scroll Over Menus',
    changes: [
      'Stopped touch scrolling over floating menus, popovers, and dropdowns (including non-overflowing menus and fixed popover headers/footers) from scrolling the page body underneath or triggering pull-to-refresh on Android.',
    ],
  },
  {
    version: '1.71.8',
    date: '2026-12-26',
    title: 'Fix chapter mapping and display',
    changes: [
      'Snap millisecond-rounded chapter boundaries onto the next track to eliminate 0s stubs on multi-track books, drop out-of-range sidecar chapters instead of clamping them, and prefer clean embedded chapters over mismatched multi-book sidecars.',
      'Sort FFMETADATA chapters ascending and normalize contiguous end times during audio conversion so merged M4Bs cannot scramble or collapse chapters.',
      'Show consistent 1-based sequential chapter IDs and an em dash instead of 0:00 for sub-second durations on the Book Details page.',
    ],
  },
  {
    version: '1.71.7',
    date: '2026-12-26',
    title: 'Stability, Offline & API Hardening',
    changes: [
      'Precached offline player modals, task tray, and download modules and isolated auxiliary lazy chunks from crashing active playback',
      'Eliminated 10-second playback heartbeat refetch storms and preserved sessionStorage detail cache during playback',
      'Fixed Narrator and Missing Series Audible detail lookups, Hardcover hc:<id> tracking/unmonitoring, and percent-sign URL decoding',
      'Fixed MetadataEmbedder queued-cancel deadlocks, batch ZIP stream backpressure/cancellation, delta ratings sync, and OpenAPI body validation',
      'Fixed BookDetailPage version-switch reset, deferred post-delete query cleanup, and native offline version preservation',
    ],
  },
  {
    version: '1.71.6',
    date: '2026-12-26',
    title: 'Harden Zustand, TanStack Query & OpenAPI Migrations',
    changes: [
      'Fixed keyed account remount teardown, store reset callback/preference isolation, and Render #1 player selector consistency',
      'Fixed cross-user cache isolation across sign-out, account switching, and aborted queries, plus progress and mutation cache invalidations',
      'Restored legacy custom theme style normalization, optional backup restore body handling, legacy missing-book field normalization, drag-and-drop transitions, and cancelled download toast dismissal',
    ],
  },
  {
    version: '1.71.5',
    date: '2026-12-26',
    title: 'Web bundle splitting & analyzer',
    changes: [
      'Added opt-in web bundle analysis (./dev analyze) with Rolldown stats and interactive treemap',
      'Cut initial boot JavaScript by ~46% by decoupling logout cache cleanup and deferring Base UI off unauthenticated screens',
      'Lazy-split secondary Book Detail panels/modals, online Library discovery views, and Admin tabs while tightening the offline service worker precache',
    ],
  },
  {
    version: '1.71.4',
    date: '2026-12-26',
    title: 'Knip dead-code checks & cleanup',
    changes: [
      'Added Knip dead-code and unused-dependency checks for server and web in ./dev and CI',
      'Removed unused exports, dead helper/modal code, unused type aliases, and duplicate exports',
      'Fixed offline web downloads staying stuck on "Saving..." after finishing due to an abort-controller cleanup race',
    ],
  },
  {
    version: '1.71.3',
    date: '2026-12-26',
    title: 'Base UI cover controls popover',
    changes: [
      'Migrated book cover change menu and URL import popover to Base UI Popover with keyboard navigation and portal positioning.',
    ],
  },
  {
    version: '1.71.2',
    date: '2026-12-26',
    title: 'Fix React Library Migration Regressions',
    changes: [
      'Fixed Admin Recycle Bin infinite re-render crash when a book is loaded, sign-out and account-switch crashes, offline mode detection, and download metadata refresh handling',
      'Fixed modal safe-area padding overrides, Tasks popover mobile swipe-to-dismiss, Sonner toast layering above modals, and Base UI radio/menu/border regressions',
      'Fixed lazy virtualized grid column sizing, portal/collapsible scroll virtualizers, row measurement after sorting or reordering, and drag-and-drop Escape and rollback handling',
    ],
  },
  {
    version: '1.71.1',
    date: '2026-12-26',
    title: 'End-to-End Typed OpenAPI Client',
    changes: [
      'Migrated all web API calls and DTO types onto a zero-dependency typed OpenAPI request wrapper backed by the server spec',
      'Completed OpenAPI 3.1 response schemas across all JSON endpoints with automated contract drift checks',
    ],
  },
  {
    version: '1.71.0',
    date: '2026-12-26',
    title: 'Narrator Audible Discovery',
    changes: [
      'Added on-demand Audible lookup on the Narrator detail page to discover missing and upcoming audiobooks',
      'Added Upcoming, Solo & Duo, and Series/Newest/Highest Rated controls with direct links to Track Series and Track Book',
    ],
  },
  {
    version: '1.70.1',
    date: '2026-12-26',
    title: 'Fix TanStack Query Cache & Refresh Regressions',
    changes: [
      'Fixed stale caches after progress, collection, stats, monitoring, and Auto Match updates',
      'Fixed cross-library Home shelves ignoring pull-to-refresh and SSE invalidations, Series 404 refetch loops, Author edit form bleed, Book version cache isolation, and History live refresh/spinner state',
    ],
  },
  {
    version: '1.70.0',
    date: '2026-12-26',
    title: 'Transient Task Notifications',
    changes: [
      'Added short-lived Sonner notifications when background tasks start, finish, or fail',
      'Clicking a notification opens the header Tasks popover and expands that task',
    ],
  },
  {
    version: '1.69.1',
    date: '2026-12-26',
    title: 'Fix Organize Files Preview Loading',
    changes: [
      'Fixed Organize Files sometimes showing a blank page with Nothing to Organize when preview requests overlapped or remounted',
      'Fixed organize previews not refreshing immediately after quick-editing metadata or catalog updates',
    ],
  },
  {
    version: '1.69.0',
    date: '2026-12-25',
    title: 'Migrate web UI primitives & overlays to Base UI',
    changes: [
      'Installed @base-ui/react and migrated Modal, CoverLightbox, SettingSwitch (and 13 inline switch sites), SegmentedTabs (and 8 tablists), SettingsPanel, RadioGroup controls, and added a shared Tooltip primitive.',
      'Migrated Select, SortDropdown, InfoPopover, ToolbarMenu, and all remaining floating menus and popovers to @base-ui/react while uninstalling @floating-ui/react and removing legacy floating and menu-keyboard helpers.',
    ],
  },
  {
    version: '1.68.0',
    date: '2026-12-25',
    title: 'Zustand stores for Player & Downloads state',
    changes: [
      'Migrated Downloads and Player state subscriptions to Zustand stores (useDownloadsStore, usePlayerStore, and usePlayerTimeStore) while preserving thin compatibility hooks and strict high-frequency playback time isolation.',
      'Migrated high-churn pages, modals, and batch actions to fine-grained Zustand selectors and zero-subscription imperative store reads to cut unnecessary React re-renders during playback and downloads.',
    ],
  },
  {
    version: '1.67.0',
    date: '2026-12-25',
    title: 'Migrate web server-state caching to TanStack Query',
    changes: [
      'Adopted @tanstack/react-query across hooks, detail views, prefetching, Home shelves, Collections, History, Changelog, Admin, Settings, Inbox, and library workspace fetches',
      'Retired ad-hoc route-cache, detail-cache, and inbox-view-cache modules while preserving offline-db fallbacks, cold-start localStorage/IndexedDB snapshots, SSE brief-reconnect guards, and cross-user cache isolation',
      'Added dedicated vendor-query Vite chunk splitting, dev-only React Query Devtools, and query cache regression tests',
    ],
  },
  {
    version: '1.66.2',
    date: '2026-12-25',
    title: 'Accessibility, Performance & UI Polish',
    changes: [
      'Fixed missing theme token styles on personal book reviews and star ratings, and split series cover collage rate limits to eliminate HTTP 429 errors when scrolling large libraries',
      'Fixed inbox count badge polling endpoint, modal safe-area bottom padding, and contrast across light themes and secondary metadata labels',
      'Improved keyboard navigation, ARIA roles/labels, and screen-reader accessibility across menus, popovers, dropdowns, modals, and tables',
      'Hardened audio/download unmount cleanup, added drag overlay support for virtualized collection sorting, reduced virtualizer layout reflows, and shrank the initial web bundle',
    ],
  },
  {
    version: '1.66.1',
    date: '2026-12-25',
    title: 'Production Readiness & Self-Hosting Hardening',
    changes: [
      'Hardened server runtime with graceful shutdown draining, pre-migration SQLite snapshots, downgrade guards, deep /health checks, log secret redaction, and single-threaded FFmpeg worker limits',
      'Added CIDR/hop-aware TRUST_PROXY handling, stricter config validation, per-endpoint rate limits & ZIP/silence-detection concurrency caps, backup gzip-bomb guards, async recycle moves, and SSO restore lockout fallback',
      'Improved PWA offline resilience with build-hashed Service Worker caches, anti-poisoning MIME checks, 5xx navigation fallback, SSE reconnect jitter & brief same-boot catch-up, and proxy 403 classification',
      'Hardened Docker Compose defaults (disk-backed /tmp, pids_limit 1024, opt-in Whisper profile), CI supply-chain checks, and expanded self-hosting reverse-proxy & rollback docs',
    ],
  },
  {
    version: '1.66.0',
    date: '2026-12-25',
    title: 'Migrate popovers, selects, and menus to Floating UI',
    changes: [
      'Replaced custom popover positioning and dismiss hooks with @floating-ui/react across all menus, selects, player controls, and page popovers while preserving app-chrome safe-area padding, scroll-fade masks, and top-layer modal stacking.',
      'Added keyboard arrow-key navigation to sort dropdowns and missing-book search menus, added collision-aware positioning to the theme preset picker, and fixed outside-click dismissal on the library icon picker.',
    ],
  },
  {
    version: '1.65.3',
    date: '2026-12-25',
    title: 'Move Themes into User Menu',
    changes: [
      'Moved the Themes button out of the top header bar and into the user menu under Settings.',
    ],
  },
  {
    version: '1.65.2',
    date: '2026-12-25',
    title: 'Cross-stack offline sync, playback & contract hardening',
    changes: [
      'Fixed Spacebar keyboard pause events failing validation and stalling the web playback-event queue, and ensured permanent 4xx errors never block queued events.',
      'Updated Service Worker background sync to write server-reconciled progress back to IndexedDB and aligned offline timestamp comparisons to chronological instants.',
      'Unified per-book audio override serialization across book list/detail/progress endpoints, added stale-track bookmark timeSec fallback, and hardened Inbox stream and ABS bookmark/refresh boundaries.',
    ],
  },
  {
    version: '1.65.1',
    date: '2026-12-25',
    title: 'Smooth Drag-and-Drop Performance',
    changes: [
      'Switched sortable row transforms to GPU-composited vertical translate3d, disabled CSS transition lag on actively dragged items, and stabilized SortableContext item arrays.',
    ],
  },
  {
    version: '1.65.0',
    date: '2026-12-25',
    title: 'Touch-Friendly Drag-and-Drop Reordering',
    changes: [
      'Added @dnd-kit drag-and-drop reordering for collections, libraries, Home page sections, and custom search links across desktop, mobile touch, and keyboard.',
    ],
  },
  {
    version: '1.64.0',
    date: '2026-12-25',
    title: 'Unified Virtualized Scrolling',
    changes: [
      'Migrated all virtualized lists and grids to @tanstack/react-virtual for smoother rendering of thousands of books, chapters, audio tracks, and logs.',
      'Replaced pagination and Load More controls on Inbox, Activity History, Changelog, and Search category tabs with seamless virtualized scrolling.',
    ],
  },
  {
    version: '1.63.1',
    date: '2026-12-25',
    title: 'Server-to-Server Sync, Sidecar & Data Integrity Hardening',
    changes: [
      'Hardened Server-to-Server Sync across all user, catalog, cover, and config categories with gzip transfer compression, optional delta (?since) export, forward-compatible preference schemas, and safe overwrite/merge handling',
      'Eliminated Drizzle migration/schema/index drift with migration 0099, FTS5 auto-integrity checks and secondary-series search, and full archival/restore for collections, Hardcover mappings, and cross-format playback progress',
      'Hardened metadata.json sidecars and file-mutating jobs (organizer, inbox import/upload, converter, versions, embedder, recycle bin, backup/restore) with unified mutation locks, SMB-safe atomic temp writes, startup temp sweep, and crash-safe rollbacks',
    ],
  },
  {
    version: '1.63.0',
    date: '2026-12-25',
    title: 'Inbox Multi-Book & Duplicate Encode Detector',
    changes: [
      'Detect staged Inbox folders containing multiple separate audiobooks or duplicate encodes of the same book and display an inline warning banner',
      'Add one-click Split action on flagged Inbox cards to expand multi-file folders into individual staged items without modifying source files on disk',
    ],
  },
  {
    version: '1.62.18',
    date: '2026-12-25',
    title: 'Hardcover Audiobooks for All Series Checks',
    changes: [
      'Series provider checks (single-series, bulk, and scheduled) now query Hardcover for all owned and tracked series when a Hardcover API token is connected.',
      'Hardcover series lookups are filtered to audiobook editions only, skipping print and ebook-only releases.',
      'Updated the Recheck Providers modal and tooltips to reflect audiobook-only Hardcover checks across all series.',
    ],
  },
  {
    version: '1.62.17',
    date: '2026-12-25',
    title: 'Rename series check to Check Providers with confirmation modal',
    changes: [
      'Renamed series Check Audible / Recheck Audible actions to Check Providers / Recheck Providers across series menus and toolbars.',
      'Added a detailed Check Providers confirmation modal on series pages explaining which providers (Audible, and Hardcover for tracked series) will be queried and what stays untouched.',
    ],
  },
  {
    version: '1.62.16',
    date: '2026-12-25',
    title: 'Remove Trailing Ellipses from Manage Menus',
    changes: [
      'Removed trailing ellipses (...) from idle action item titles in the Series, Selection, and Libraries manage menus for consistency.',
    ],
  },
  {
    version: '1.62.15',
    date: '2026-12-25',
    title: 'Compact Browse Sort Indicator',
    changes: [
      "Right-align the active sort indicator in the browse summary bar and remove the 'Sorted by' prefix.",
    ],
  },
  {
    version: '1.62.14',
    date: '2026-12-25',
    title: 'Rename rating-only Check Audible action to Refresh Ratings',
    changes: [
      'Renamed the rating-only "Check Audible" action to "Refresh Ratings" in the single-book and multi-select manage menus (keeping "Check Audible" when grouped series are selected).',
    ],
  },
  {
    version: '1.62.13',
    date: '2026-12-25',
    title: 'Quick Match Menu Copy',
    changes: [
      'Updated series Quick Match subtext and Inbox auto-Quick Match checkbox label to reflect multi-provider matching instead of Audible only',
    ],
  },
  {
    version: '1.62.12',
    date: '2026-12-25',
    title: 'Whole-Repo Reliability, Security & Performance Hardening',
    changes: [
      'Fixed book version ID validation for pre-migration libraries, Unicode download filenames, scanner primary-version track linking, transactional version recycling/restoring, organizer alternate-version moves, Smart Merge sync timestamps, SSE connection cleanup, and Mutagen tag deletion when clearing optional metadata fields',
      'Hardened Audiobookshelf (/abs) compatibility (multi-track chapter offsets, restricted/trashed book filtering, shared login lockout, live progress/bookmark events, and lighter library listings) and Audible HTML sanitization',
      'Fixed web player loading-state skip/bookmark position resets, multi-track activity/pagehide sync, Library Clear-all and My Rating filter bugs, shared-browser logout cache cleanup, and reduced cold-boot bundle size and Library re-renders',
    ],
  },
  {
    version: '1.62.11',
    date: '2026-12-25',
    title: 'Android Bridge & Audio Parity Fixes',
    changes: [
      'Wired Auto-Normalize, DRC, per-book override reset, and version-aware playback through the native Android bridge with older-APK fallbacks',
      'Fixed End-of-Chapter fade/warning math for multi-track chapters and added remote_sync playback history support',
    ],
  },
  {
    version: '1.62.10',
    date: '2026-12-25',
    title: 'Remove inbox auto-disambiguation',
    changes: [
      'Stop auto-appending narrator to standalone titles on conflict, disable dramatized-in-series rewriting in Inbox matching, and stop auto-renaming colliding track/companion filenames',
    ],
  },
  {
    version: '1.62.9',
    date: '2026-12-25',
    title: 'Inbox series conflict handling',
    changes: [
      'Stop auto-appending the narrator in parentheses to series names on inbox destination conflicts',
    ],
  },
  {
    version: '1.62.8',
    date: '2026-12-25',
    title: 'Inbox Match Modal Audio Preview',
    changes: [
      'Added audio preview play/pause and 5-second bidirectional seek controls to the Inbox Match Book Metadata modal header.',
    ],
  },
  {
    version: '1.62.7',
    date: '2026-12-25',
    title: 'Inbox Match Review & Save',
    changes: [
      'Inbox Match Book Metadata modal now stages selected search results into the top metadata fields, scrolls to the top for review/editing, and commits via a Save button instead of auto-applying.',
    ],
  },
  {
    version: '1.62.6',
    date: '2026-12-25',
    title: 'Inbox Series Sync Grouping',
    changes: [
      'Scope per-book series name syncing on the Inbox page strictly to the active grouping mode (Author/Series, Series -> Narrator, or Folder).',
    ],
  },
  {
    version: '1.62.5',
    date: '2026-12-25',
    title: 'Inbox Manual Match',
    changes: [
      'Stop auto-searching when opening the Inbox Match Book Metadata modal so you can adjust fields before clicking Search.',
    ],
  },
  {
    version: '1.62.4',
    date: '2026-12-25',
    title: 'Media, Sync & Reliability Polish',
    changes: [
      'Fixed preview-only player close syncing, MediaSession cleanup, Inbox preview error attribution, and audiobook transcript narrator parsing',
      'Hardened bookmark remapping on conversion/purge, MP3 probe metadata, trashed-book filtering, chunked SQL queries, server-to-server sync completeness, and subprocess timeouts',
    ],
  },
  {
    version: '1.62.3',
    date: '2026-12-25',
    title: 'Inbox compact Links dropdown',
    changes: [
      'Hide the Links button text on Inbox cards when keeping it would cause the action row to wrap onto a second line (such as during audio preview playback on narrow screens).',
    ],
  },
  {
    version: '1.62.2',
    date: '2026-12-25',
    title: 'Sync, Audio Identify & SSE Hardening',
    changes: [
      'Hardened offline bookmark sync ID remapping, service worker app-shell caching, and background sync locking',
      'Added abort/timeout handling and primary-version filtering for audio identification, fixed Hardcover rating/review sync, and hardened SSE session revocation and job locking',
    ],
  },
  {
    version: '1.62.1',
    date: '2026-12-24',
    title: 'Security, Data Integrity & Stability Hardening',
    changes: [
      'Fixed backup restore foreign-key integrity, tar archive validation, and safe cross-device folder moves',
      'Hardened missing-books/series permissions, Audio Identification SSRF/key handling, and ABS session audience isolation',
      'Fixed scanner non-primary version handling, multi-version Recycle Bin/Organizer/delete integrity, audioTranscript sync, and web Play resume deadlock',
    ],
  },
  {
    version: '1.62.0',
    date: '2026-12-24',
    title: 'Inbox Folder Grouping',
    changes: [
      'Added a Group: Folder view mode on the Inbox page to group staged audiobooks by their direct parent filesystem folder (including top-level book folders) while keeping loose inbox-root files standalone.',
      'Added folder-level bulk selection, target library/folder assignment, and an inline bulk editor for Author(s), Series, and Narrator(s) that preserves untouched mixed fields.',
    ],
  },
  {
    version: '1.61.3',
    date: '2026-12-24',
    title: 'Inbox Preview 5s Seek Controls',
    changes: [
      'Added compact 5-second rewind and fast-forward buttons on each side of the Inbox audio preview Play/Pause button for quick scrubbing.',
    ],
  },
  {
    version: '1.61.2',
    date: '2026-12-24',
    title: 'Group Compact Multi-Part M4B Files',
    changes: [
      'Group multi-part .m4b audiobooks with compact zero-padded release codes (such as MISTBORN0301.m4b–MISTBORN0303.m4b) into a single book in Inbox and library scans instead of splitting each part into a separate book.',
    ],
  },
  {
    version: '1.61.1',
    date: '2026-12-24',
    title: 'Split Multi-Narrator Series in Inbox',
    changes: [
      'In Series → Narrator inbox grouping mode, books in the same series with different primary narrators (e.g., GraphicAudio vs. solo narrator editions) now split into separate series groups with narrator-scoped library and rename actions.',
    ],
  },
  {
    version: '1.61.0',
    date: '2026-12-24',
    title: 'Inbox Series → Narrator Grouping',
    changes: [
      'Added a toolbar toggle on the Inbox page to switch between Author / Series and Series → Narrator grouping, grouping standalone books by primary narrator with bulk selection, library assignment, and inline narrator rename.',
    ],
  },
  {
    version: '1.60.1',
    date: '2026-12-24',
    title: 'Clearer Scan Inbox Toast Progress',
    changes: [
      'Show live metadata provider, Audible region, enrichment, and audio-intro transcription status in the Scan Inbox toast during Quick Matching',
    ],
  },
  {
    version: '1.60.0',
    date: '2026-12-24',
    title: 'Audio Transcript Match Card',
    changes: [
      'Display detected audio transcript credits as a unified result card in Inbox and Library match modals with local/embedded cover art',
      'Add local inbox cover preview endpoint for staged audio files',
    ],
  },
  {
    version: '1.59.1',
    date: '2026-12-24',
    title: 'Fix Inbox match modal scrolling',
    changes: [
      'Scroll the Match Book Metadata form and audio-identify panel together with results so matches stay visible on mobile.',
    ],
  },
  {
    version: '1.59.0',
    date: '2026-12-24',
    title: 'Audio Intro/Outro Book Identification',
    changes: [
      'Added Audio Intro/Outro Identification in Admin Integrations supporting both Gemini API and OpenAI-compatible / local Whisper servers',
      'Added on-demand Identify from Audio actions in Inbox and Book Detail match panels plus an opt-in Inbox fallback toggle',
    ],
  },
  {
    version: '1.58.12',
    date: '2026-12-24',
    title: 'Compact Metadata Match Provider Link',
    changes: [
      'Moved the external provider link on metadata match result cards into the provider badge below the author so titles have more room on mobile and provider names are not duplicated.',
    ],
  },
  {
    version: '1.58.11',
    date: '2026-12-24',
    title: 'Fix Sequel False-Positive Auto-Match',
    changes: [
      'Prevented auto-match from matching differently titled sequels via synthesized series+book-number variants when the local book has no sequence number',
      'Passed local audiobook duration to Hardcover edition selection so alternate narrator editions match more accurately',
    ],
  },
  {
    version: '1.58.10',
    date: '2026-12-24',
    title: 'Provider Links in Metadata Match Results',
    changes: [
      'Show external links for all metadata providers (Hardcover, Apple Books, Google Books, Open Library, LibriVox, Internet Archive, and Audible) in Inbox and Book Detail match results.',
    ],
  },
  {
    version: '1.58.9',
    date: '2026-12-24',
    title: 'Compact Mobile Inbox Delete Button',
    changes: [
      'Show an icon-only Delete button on mobile inbox cards while keeping the full label on larger screens',
    ],
  },
  {
    version: '1.58.8',
    date: '2026-12-24',
    title: 'Inbox Path Parser & Novella Matching',
    changes: [
      'Skip narrator subfolders (e.g. Author/Series/Narrator/Book) when inferring series from folder paths so narrators are no longer grouped as series',
      'Soften Audible sequence-conflict scoring for decimal novella numbering (e.g. #2.3 vs #3.1) when title, author, narrator, and exact duration all match',
    ],
  },
  {
    version: '1.58.7',
    date: '2026-12-24',
    title: 'Security, Sync & Playback Reliability Fixes',
    changes: [
      'Isolated Audiobookshelf (/abs) and native refresh tokens by session audience',
      'Fixed multi-track ABS progress updates, chapter filtering, and progress shelves',
      'Added rollback on partial Recycle Bin file moves and backup restore locking',
      'Prevented cross-book seek overwrites, duplicate offline bookmarks, and My Rating filter resets',
    ],
  },
  {
    version: '1.58.6',
    date: '2026-12-24',
    title: 'Fix Merge / Convert Audio Request Error',
    changes: [
      'Send Content-Type: application/json on audio conversion requests so starting a conversion no longer fails with an error',
      'Return accurate HTTP status codes (such as 415 Unsupported Media Type) from the API error handler instead of 500 Internal Server Error',
    ],
  },
  {
    version: '1.58.5',
    date: '2026-12-24',
    title: 'Disable Inbox Card Dropdowns in Lockdown',
    changes: [
      'Disable and auto-close the Links, Edit metadata, and Files & paths dropdowns on inbox cards during scans, imports, and deletes',
    ],
  },
  {
    version: '1.58.4',
    date: '2026-12-24',
    title: 'Auto-select Web changelog tab on Android',
    changes: [
      'Automatically open the Web tab on the Changelog page on Android when a Web update is available and no Android update is pending.',
    ],
  },
  {
    version: '1.58.3',
    date: '2026-12-23',
    title: 'Persist Audible & metadata-sources refreshes via POST',
    changes: [
      'Added POST refresh endpoints for single-author/series Audible missing checks and book metadata sources while keeping GET strictly read-only',
    ],
  },
  {
    version: '1.58.2',
    date: '2026-12-23',
    title: 'API security & OpenAPI hardening',
    changes: [
      'Hardened API authorization for trashed books, author portraits, and activity events',
      'Converted remaining routes to OpenAPI with strict Zod validation, sanitized error responses, and added rate-limit headers & optional pagination',
    ],
  },
  {
    version: '1.58.1',
    date: '2026-12-23',
    title: 'Lock Inbox During Scan',
    changes: [
      'Lock inbox controls, modals, and streamed cards while an inbox scan is in progress so edits cannot be overwritten mid-scan',
    ],
  },
  {
    version: '1.58.0',
    date: '2026-12-23',
    title: 'Smart Audible Region Auto-Match & Narrator Search',
    changes: [
      'Automatically fall back across Audible storefronts during auto-match when language, narrator, duration, or ASIN signals indicate a regional edition',
      'Add Narrator input to Inbox and Library manual match modals and an Audible Region selector to Inbox manual match',
    ],
  },
  {
    version: '1.57.0',
    date: '2026-12-23',
    title: 'Inbox Search',
    changes: [
      'Added a search bar to the Inbox page to filter staged audiobooks by title, author, narrator, series, identifiers, file paths, or target library',
    ],
  },
  {
    version: '1.56.6',
    date: '2026-12-23',
    title: 'Fix Inbox Links menu transparency',
    changes: [
      'Promoted the External Links dropdown menu to the browser top layer so unselected Inbox card dimming no longer makes the popup transparent or traps it behind adjacent cards.',
    ],
  },
  {
    version: '1.56.5',
    date: '2026-12-23',
    title: 'Wrap long paths in history details',
    changes: [
      'Wrapped long file and import paths in expanded History activity detail cards so they no longer truncate on narrow screens.',
    ],
  },
  {
    version: '1.56.4',
    date: '2026-12-23',
    title: 'Lock Inbox Controls During Import & Delete',
    changes: [
      'Lock all mutating inbox controls, close open edit/action modals, and stop audio previews while an inbox import or delete job is running, while showing an in-page status banner and keeping read-only inspection usable.',
    ],
  },
  {
    version: '1.56.3',
    date: '2026-12-23',
    title: 'Clickable Inbox series headers',
    changes: [
      'Allow clicking anywhere on an Inbox series group header to toggle selection of all books in the series',
    ],
  },
  {
    version: '1.56.2',
    date: '2026-12-23',
    title: 'Sync, Security, and Performance Fixes',
    changes: [
      'Fixed Audiobookshelf multi-track progress sync and reduced memory usage on large library routes',
      'Blocked symlink escapes in library file downloads, excluded non-primary versions from batch ZIPs, and hardened backup upload stream error handling',
      'Isolated offline queues across Web account switches, fixed PWA background bookmark sync retries, fixed progress sync races and non-finite track-end duration, and decoupled 30s playback ticks from library re-filtering',
    ],
  },
  {
    version: '1.56.1',
    date: '2026-12-23',
    title: 'Uncheck Inbox Results by Default',
    changes: [
      'Newly scanned inbox audiobooks now default to unchecked so you can explicitly select which items to import or bulk-edit.',
    ],
  },
  {
    version: '1.56.0',
    date: '2026-12-23',
    title: 'Inbox Scan Confirmation & Skip Matched',
    changes: [
      'Added a confirmation modal before scanning the inbox that explains what the scan will do, summarizes currently scanned books, and confirms no files on disk are moved or deleted',
      'Added a Skip books already matched option (enabled by default) so unchanged auto-matched and manually matched books and their staged edits are preserved during rescans',
    ],
  },
  {
    version: '1.55.9',
    date: '2026-12-23',
    title: 'Inbox Series Header Layout',
    changes: [
      'Improved the Inbox series group header layout so long series names wrap cleanly, the edit button aligns to the right, and book count, narrator, library selector, and match badge share a consistent alignment on mobile and desktop.',
    ],
  },
  {
    version: '1.55.8',
    date: '2026-12-23',
    title: 'Faster Inbox Selection',
    changes: [
      'Debounced Inbox checkbox toggles, cancelled stale in-flight preview requests, and delayed the Updating indicator so rapid selection feels instant',
      'Accelerated server-side Inbox preview by skipping audio file disk fingerprinting when no peers share a track count and size, caching unchanged fingerprints, and querying only needed book columns',
    ],
  },
  {
    version: '1.55.7',
    date: '2026-12-23',
    title: 'Inbox Card View Only',
    changes: [
      'Removed Compact List, Destination Tree, and Split views from the Inbox page so it always uses the card view.',
    ],
  },
  {
    version: '1.55.6',
    date: '2026-12-23',
    title: 'Inbox Series Selection & Pagination',
    changes: [
      'Added a tri-state checkbox next to each series title on the Inbox page (Cards and Split views, matching Compact and Tree views) to select or deselect all books in a series at once',
      'Updated Inbox pagination to keep series intact across page boundaries and show accurate item ranges per page',
    ],
  },
  {
    version: '1.55.5',
    date: '2026-12-23',
    title: 'Inbox Edit Metadata Collapsed by Default',
    changes: [
      'Kept the Edit metadata panel collapsed by default on all Audiobook Inbox cards regardless of match confidence or status.',
    ],
  },
  {
    version: '1.55.4',
    date: '2026-12-23',
    title: 'Series-Level Inbox Library Selector',
    changes: [
      'Moved target library and folder selection to the series group header in Inbox Cards and Compact List views so changing a series updates all staged books in that series across pages',
      'Kept standalone book library selectors intact, added a Mixed state when books in a series diverge, and added a per-book library override inside Edit metadata',
    ],
  },
  {
    version: '1.55.3',
    date: '2026-12-23',
    title: 'Unified Inbox List',
    changes: [
      'Removed the Ready, Low Confidence, and Conflicts tabs on the Inbox page so all staged audiobooks are listed together',
    ],
  },
  {
    version: '1.55.2',
    date: '2026-12-23',
    title: 'Inbox series edit icon',
    changes: [
      'Made the Inbox series group edit button a compact pencil icon positioned right before the series title.',
    ],
  },
  {
    version: '1.55.1',
    date: '2026-12-23',
    title: 'Inbox Header Import Button',
    changes: [
      'Moved the Import Selected button into the sticky Inbox page header so it stays accessible while scrolling.',
    ],
  },
  {
    version: '1.55.0',
    date: '2026-12-23',
    title: 'Selectable Inbox Views',
    changes: [
      'Added a 4-way view switcher on the Audiobook Inbox page: Cards, Compact List, Destination Tree (Library → Author → Series → Book), and Split View (desktop master-detail with keyboard navigation and mobile bottom sheet), saved in browser storage.',
    ],
  },
  {
    version: '1.54.3',
    date: '2026-12-23',
    title: 'Fix omnibus range & decimal series indices',
    changes: [
      'Read Hardcover book_series.details ranges (e.g. 1-3) for omnibuses instead of collapsing to the numeric sort position',
      'Fix local folder/filename and tag parsers splitting leading ranges (01-03) and decimals (01.5) into #1',
    ],
  },
  {
    version: '1.54.2',
    date: '2026-12-23',
    title: 'Remove Inbox + (Narrator) Button',
    changes: ['Removed the + (Narrator) button from Inbox series group headers.'],
  },
  {
    version: '1.54.1',
    date: '2026-12-23',
    title: 'Click Inbox Cards to Select',
    changes: [
      'Clicking anywhere on an Inbox item card now checks or unchecks it while ignoring buttons, links, dropdowns, forms, and text selection.',
    ],
  },
  {
    version: '1.54.0',
    date: '2026-12-22',
    title: 'Inbox Narrator & Series Grouping',
    changes: [
      'Show and edit narrators directly on Audiobook Inbox cards.',
      'Automatically append the first narrator in parentheses to series metadata (or book title for standalone books) when a destination conflict is caused by different narrators.',
      'Group staged Inbox books by series with group-level series editing and a one-click + (Narrator) action.',
    ],
  },
  {
    version: '1.53.7',
    date: '2026-12-22',
    title: 'Inbox Conflicts Card Collapse',
    changes: ['Kept Edit metadata collapsed by default on staged items in the Conflicts tab'],
  },
  {
    version: '1.53.6',
    date: '2026-12-22',
    title: 'Inbox Scan Concurrency',
    changes: [
      'Increased inbox scan Audible matching concurrency from 2 to 4 (backed by the shared rate-limit gate)',
    ],
  },
  {
    version: '1.53.5',
    date: '2026-12-22',
    title: 'Audible Auto-Match Query Completion',
    changes: [
      'Kept Audible auto-match searching remaining query variants when an initial Audible result is below the confident match threshold (e.g. wrong-duration edition) instead of falling through early to iTunes',
      "Added stripped bare-title fallback query for '<Series> <N> - <Title>' tags so alternate/dramatized Audible editions are discovered during scan",
    ],
  },
  {
    version: '1.53.4',
    date: '2026-12-22',
    title: 'Audible Rate-Limit Backoff',
    changes: [
      'Lowered inbox scan Audible matching concurrency from 6 to 2 to reduce rate limiting during large scans',
      'Added shared Audible HTTP 429 cooldown and retry backoff (honoring Retry-After) with live progress status before falling back to other providers',
    ],
  },
  {
    version: '1.53.3',
    date: '2026-12-22',
    title: 'Inbox dramatized duplicate detection',
    changes: [
      'Ignore dramatized vs standard edition mismatches and distinct series book numbers when detecting title/author duplicates in Audiobook Inbox',
    ],
  },
  {
    version: '1.53.2',
    date: '2026-12-22',
    title: 'Clear Inbox Results on Scan',
    changes: [
      'Clear stale inbox results immediately when starting a scan and restore them if the scan fails or is cancelled.',
      'Disable Import Selected while an inbox scan is in progress.',
    ],
  },
  {
    version: '1.53.1',
    date: '2026-12-22',
    title: 'Auto-Save Admin Integrations Settings',
    changes: [
      'Auto-save Auto Match Providers & Rules and Google Books API key settings in the Admin Integrations tab and remove manual Save buttons.',
    ],
  },
  {
    version: '1.53.0',
    date: '2026-12-22',
    title: 'Dramatized Series Option',
    changes: [
      'Added an Auto Match setting to move dramatized tags (e.g. [Dramatized Adaptation]) from matched titles into series names as "(Dramatized)", keeping dramatized editions separated from standard narrations while preserving Audible series tracking.',
    ],
  },
  {
    version: '1.52.20',
    date: '2026-12-22',
    title: 'Smarter embedded tag and path metadata combining',
    changes: [
      'Combine embedded audio tags with deep folder paths to extract series from album/title tags, demote studio artist tags like GraphicAudio to narrator/publisher, fall back from SKU code titles, and keep local covers over Google Books placeholders.',
    ],
  },
  {
    version: '1.52.19',
    date: '2026-12-22',
    title: 'Fix part-of-total series parsing',
    changes: [
      'Prevent parenthetical part indicators like (1 of 6) from being parsed as a series name and book number during inbox and library scans.',
    ],
  },
  {
    version: '1.52.18',
    date: '2026-12-22',
    title: 'Inbox Author/Series Sort',
    changes: [
      'Sort Inbox staged results by author, then series, then numeric book sequence number (with standalones sorted by title after series).',
    ],
  },
  {
    version: '1.52.17',
    date: '2026-12-22',
    title: 'Fix Task Toast Expand Arrows',
    changes: [
      'Flipped the expand/collapse chevron arrows on task toast cards so they point down when collapsed and up when expanded.',
    ],
  },
  {
    version: '1.52.16',
    date: '2026-12-22',
    title: 'External Provider Fallback & Inbox Match Confidence',
    changes: [
      'External metadata providers (Hardcover, Apple Books, Google Books, etc.) now try filename/folder fallback queries before falling through to lower-priority providers.',
      'Inbox manual match results now display color-coded confidence percentages with breakdown tooltips and duration match highlights, and Auto search stops early once a confident match is found.',
    ],
  },
  {
    version: '1.52.15',
    date: '2026-12-22',
    title: 'Live Scan Inbox Toast Details',
    changes: [
      'Stream discovered audiobook items and per-book details into the Scan Inbox task toast while the scan is running instead of waiting until completion',
    ],
  },
  {
    version: '1.52.14',
    date: '2026-12-22',
    title: 'Compact Audiobook Inbox top controls',
    changes: [
      'Keep Inbox status tabs on a single non-wrapping row and streamline the selection summary',
      'Combine page-size selector and pagination into one compact single-row bar on mobile and desktop',
      'Scope Inbox selection count, Select/Deselect Page, and bulk actions (Import, Assign Library, Delete) strictly to the books shown on the current page',
    ],
  },
  {
    version: '1.52.13',
    date: '2026-12-22',
    title: 'Serve PWA manifest network-first',
    changes: [
      'Serve manifest.webmanifest network-first in the Service Worker with offline cache fallback so PWA update checks do not see stale app names or icons',
    ],
  },
  {
    version: '1.52.12',
    date: '2026-12-22',
    title: 'Inbox Low Confidence Tab',
    changes: [
      'Added an exclusive Low Confidence tab to Audiobook Inbox separating low-confidence and unmatched items from matched ready items',
    ],
  },
  {
    version: '1.52.11',
    date: '2026-12-22',
    title: 'Inbox Format Indicators',
    changes: [
      'Indicate differing audio file extensions (e.g., .mp3 vs .m4b) on inbox duplicate warnings for both intra-batch and existing library matches',
      'Show audio file extension(s) alongside the track count on Audiobook Inbox cards',
    ],
  },
  {
    version: '1.52.10',
    date: '2026-12-22',
    title: 'Audit security, backup, sync, and offline fixes',
    changes: [
      'Preserved cover art during backup restore crash retries and prevented concurrent restore staging races',
      'Hardened SSO email verification, rate limiting, reverse-proxy IP detection, and DNS-pinned OIDC fetches',
      'Fixed IndexedDB partial track deletion, offline bookmark sync ID remapping, ABS compat routes, and organizer/inbox file safety',
    ],
  },
  {
    version: '1.52.9',
    date: '2026-12-21',
    title: 'Inbox Metadata Editor Save & Cancel',
    changes: [
      'Added explicit Save and Cancel buttons with local draft state to the Edit metadata panel on staged Audiobook Inbox cards.',
    ],
  },
  {
    version: '1.52.8',
    date: '2026-12-21',
    title: 'Inbox Files & Paths Collapsed by Default',
    changes: [
      'Collapsed the Files & paths panel by default on staged Audiobook Inbox cards to reduce clutter.',
    ],
  },
  {
    version: '1.52.7',
    date: '2026-12-21',
    title: 'Inbox duplicate links & collapsed paths',
    changes: [
      'Link intra-batch possible duplicates in Audiobook Inbox to their matching staged item',
      'Collapse Source, Destination, and Track filenames by default in FilePathsPreviewPanel',
    ],
  },
  {
    version: '1.52.6',
    date: '2026-12-21',
    title: 'Inbox Match Provider Badges',
    changes: [
      'Show the matched metadata provider (e.g. Audible, Google Books, Open Library) on inbox book cards for confident, low-confidence, and manual matches',
    ],
  },
  {
    version: '1.52.5',
    date: '2026-12-21',
    title: 'Tasks popover swipe-up-to-dismiss',
    changes: [
      'Allow swiping the Tasks popover upward to dismiss it on touch devices once scrolled to the bottom or via a mobile bottom grab handle.',
    ],
  },
  {
    version: '1.52.4',
    date: '2026-12-21',
    title: 'Scheduled Task Type Info Popover',
    changes: [
      'Added an info icon popover to each scheduled task type badge in Admin → Schedules explaining what the task does.',
    ],
  },
  {
    version: '1.52.3',
    date: '2026-12-21',
    title: 'Multi-page performance fixes',
    changes: [
      'Use size=small cover thumbnails in OrganizePlanItemRow to eliminate 506 kB image waste',
      'Reserve stable category-chip height on HistoryPage to cut CLS from 0.16 to 0.01',
      'Defer useContainerWidth initial measurement to requestAnimationFrame to eliminate ForcedReflow on virtualized pages',
    ],
  },
  {
    version: '1.52.2',
    date: '2026-12-21',
    title: 'Responsive series collage srcSet & backdrop reflow fix',
    changes: [
      'Add 256px medium series-collage variant and responsive 160w/256w/500w srcSet on SeriesCard',
      'Defer PageAmbientBackdrop initial scrollY read to requestAnimationFrame',
    ],
  },
  {
    version: '1.52.1',
    date: '2026-12-21',
    title: 'Performance optimizations',
    changes: [
      'Defer HorizontalShelf scroll-state measurement to requestAnimationFrame to eliminate forced synchronous layout',
      'Tighten series-collage WebP compression (quality 75, level 4) while preserving 500x500 resolution for resized cards',
      'Deduplicate concurrent in-flight GET API requests and defer non-critical startup version/inbox checks to idle',
    ],
  },
  {
    version: '1.52.0',
    date: '2026-12-20',
    title: 'Missing series detail pages',
    changes: [
      'Added /missing-series/:seriesName detail pages and clickable links from author missing books, missing/tracked book pages, and series discovery.',
    ],
  },
  {
    version: '1.51.6',
    date: '2026-12-20',
    title: 'Author Upcoming Books & Hardcover Lookup',
    changes: [
      'Query Audible (-ReleaseDate) and Hardcover during Author Refresh Missing & Upcoming and surface upcoming counts in the Manage menu and section badges',
    ],
  },
  {
    version: '1.51.5',
    date: '2026-12-20',
    title: 'Group missing books for secondary series in Library',
    changes: [
      'Group missing books belonging to unrepresented secondary series (such as Maasverse) into a collapsed series card in the Library grid and list views instead of scattering them as individual missing book cards.',
    ],
  },
  {
    version: '1.51.4',
    date: '2026-12-20',
    title: 'Recycle Bin Restore Confirmation',
    changes: [
      'Require a confirmation modal before restoring single or bulk items from the Recycle Bin and recycled audio versions on book detail pages.',
    ],
  },
  {
    version: '1.51.3',
    date: '2026-12-20',
    title: 'Recycle bin exact expiry durations',
    changes: [
      "Show exact auto-purge countdown and overdue duration (e.g. 'Auto-purges in 5d 3h' or 'Expired 2d 5h ago') in the Recycle Bin and trashed book versions instead of 'Expires soon'.",
    ],
  },
  {
    version: '1.51.2',
    date: '2026-12-20',
    title: 'Direct book navigation in toast notifications',
    changes: [
      'Clicking a book row in toast notifications now navigates directly to its detail page instead of expanding an inline dropdown',
    ],
  },
  {
    version: '1.51.1',
    date: '2026-12-20',
    title: 'Up Next for nearly-finished books',
    changes: [
      'Surface the next book in a series in Up Next when the previous book is nearly finished (>= 95% with <= 15 minutes remaining, or >= 98%) without auto-marking it finished',
    ],
  },
  {
    version: '1.51.0',
    date: '2026-12-20',
    title: 'Auto-Play Next Book in Series',
    changes: [
      'Automatically load and play the next consecutive book in the same series when playback finishes (never skipping a missing number).',
      'Added synced Player Settings toggles for Series Auto-Play and optional decimal/novella entries.',
    ],
  },
  {
    version: '1.50.8',
    date: '2026-12-20',
    title: 'Fix Android progress sync validation',
    changes: [
      'Accept explicit null values for creditDuration and optional Android client fields on progress, bookmark, playback history, and activity endpoints',
    ],
  },
  {
    version: '1.50.7',
    date: '2026-12-20',
    title: 'Fix homepage layout shift on back navigation',
    changes: [
      'Render all Home sections immediately on browser back (POP) and return visits so scroll restoration does not jump',
      'Back Home shelf caches with an in-memory cache so async shelves hydrate synchronously even when localStorage quota is full',
    ],
  },
  {
    version: '1.50.6',
    date: '2026-12-19',
    title: 'Rebrand to Advanced Audiobook Server',
    changes: [
      'Updated Web PWA, login screen, settings copy, API docs, and documentation branding to Advanced Audiobook Server (short name Adv Audiobooks).',
    ],
  },
  {
    version: '1.50.5',
    date: '2026-12-19',
    title: 'Preserve active track timeline on metadata refresh',
    changes: [
      'Keep active book tracks, chapters, and duration intact during metadata refreshes when playing an older downloaded version',
    ],
  },
  {
    version: '1.50.4',
    date: '2026-12-19',
    title: 'Themes Panel Order',
    changes: ['Move Chrome Style above Surface & Style on the Themes page.'],
  },
  {
    version: '1.50.3',
    date: '2026-12-19',
    title: 'Phase 4 Performance Polish',
    changes: [
      'Server: Fold scanner missing-book history writes into markMissingTx, cache bookHistoryEnabled per scan, and pass bookMeta to skip redundant lookups',
    ],
  },
  {
    version: '1.50.2',
    date: '2026-12-19',
    title: 'Phase 3 Performance Polish',
    changes: [
      'Server & DB: SQL pagination for Continue Listening, ID-only FTS projection, shared SQL chunking, async hot-path filesystem calls, bounded subprocess concurrency, ABS compat SQL queries, and daily session/collage/PRAGMA optimize maintenance',
      'Web: Incremental virtualizer offsets with explicit row gaps, ConvertAudioPage Blob URL leak fix, split PageAmbient/HeaderBack contexts, rAF-coalesced scroll listeners, card backdrop-blur removal, and O(log N) chapter lookup',
    ],
  },
  {
    version: '1.50.1',
    date: '2026-12-19',
    title: 'Core architecture & startup performance',
    changes: [
      'Split LibraryPage, HomePage, CustomizeHomeModal, and 114 built-in theme CSS blocks out of initial load (-31% entry JS, -35% gzipped CSS)',
      'Added per-book DownloadsContext subscriptions, released idle MobileNowPlayingSheet GPU layers, trimmed SW precache to offline-essential chunks, and optimized server sync/browse/index queries',
    ],
  },
  {
    version: '1.50.0',
    date: '2026-12-19',
    title: 'Per-Component Borders',
    changes: [
      'Added collapsible per-component border controls under Borders in Surface & Style (Cards, Panels & dividers, Inputs & controls, Modals & dialogs, Menus/popovers/toasts, Headers, and Sidebar & nav menu), matching the per-component Shadows drawer.',
    ],
  },
  {
    version: '1.49.7',
    date: '2026-12-19',
    title: 'Cap Tasks popup max height',
    changes: [
      'Capped the Tasks popup height at 560px on tall screens while still clamping above the player bar on smaller viewports',
    ],
  },
  {
    version: '1.49.6',
    date: '2026-12-19',
    title: 'Performance & resource optimizations',
    changes: [
      'Eliminated scroll-frame sessionStorage thrashing on Android WebView and closed-filter recomputations in Library',
      'Optimized library scans, batch job persistence, async audio file moves, large JSON compression, and embed job memory',
    ],
  },
  {
    version: '1.49.5',
    date: '2026-12-19',
    title: 'Show total reviews on series avg rating',
    changes: [
      'Show the total review count in parentheses after the book count on the series Avg Rating row',
    ],
  },
  {
    version: '1.49.4',
    date: '2026-12-19',
    title: 'Exclude unadded author books from releases',
    changes: [
      'Only show missing and upcoming releases from owned series, tracked series, and tracked books in Recently Released and Upcoming Releases',
    ],
  },
  {
    version: '1.49.3',
    date: '2026-12-19',
    title: 'Fix Tasks popup scrolling & scrollbar',
    changes: [
      'Fixed task cards squishing instead of scrolling when many tasks pile up in the Tasks popup',
      'Added a themed thin scrollbar, scroll-edge fade cue, and scroll position preservation during live task updates',
    ],
  },
  {
    version: '1.49.2',
    date: '2026-12-19',
    title: 'Require concrete library for tracked items',
    changes: [
      'Removed the All libraries option from Tracked Series and Tracked Book editors so tracked items always belong to a specific library',
    ],
  },
  {
    version: '1.49.1',
    date: '2026-12-19',
    title: 'Fix tracked series library update',
    changes: [
      'Update the displayed library, active route, and caches immediately when changing a tracked series library and saving',
    ],
  },
  {
    version: '1.49.0',
    date: '2026-12-19',
    title: 'Auto-detect target library on Add New',
    changes: [
      'Added automatic per-item library suggestions on Add New using Audible and Hardcover genres, routing rules, and existing library history',
      'Added inline per-card library selectors and genre badges so destination libraries are always visible and overridable before tracking',
    ],
  },
  {
    version: '1.48.0',
    date: '2026-12-19',
    title: 'Customizable Search Links & Presets',
    changes: [
      'Added a Customize links shortcut to missing and upcoming book search link menus',
      'Added enable/disable toggles and unified drag/arrow ordering for built-in presets (Audible, Goodreads, The StoryGraph, Hardcover, Amazon) and custom search links in Settings',
    ],
  },
  {
    version: '1.47.0',
    date: '2026-12-19',
    title: 'Expandable Batch Job Item Details',
    changes: [
      'Click any completed, skipped, or failed item in background tasks or activity history to expand full unwrapped details, structured per-item stats, and a detail page link',
      'Multiple items can stay expanded simultaneously across all 28 batch job types, library scans, metadata embeds, downloads, and uploads',
    ],
  },
  {
    version: '1.46.0',
    date: '2026-12-19',
    title: 'Per-Component Shadows',
    changes: [
      'Added collapsible per-component shadow controls under Shadows in Surface & Style (Cards, Covers, Modals & dialogs, Menus/popovers/toasts, Player & sheets, and Toolbars & headers), each with independent intensity presets and Shadow tint.',
    ],
  },
  {
    version: '1.45.2',
    date: '2026-12-19',
    title: 'Fix Spurious Scan Updates After Convert',
    changes: [
      'Store truncated track mtimeMs during audio conversion so converted books are not flagged as modified on the next scan.',
      'Skip redundant cover refreshes when cover.jpg is unchanged or extracted cover art matches the existing cached cover hash.',
    ],
  },
  {
    version: '1.45.1',
    date: '2026-12-19',
    title: 'Themes Panel Order',
    changes: ['Move Color Theme above Surface & Style on the Themes page.'],
  },
  {
    version: '1.45.0',
    date: '2026-12-19',
    title: 'Show Missing Books & 0-Book Series in Library',
    changes: [
      'Show missing/upcoming books, tracked books, and 0-book tracked series directly on the Library page by default (grouped inside series cards when Group Series is on and inline when off), with a Show Missing toggle in the View menu',
    ],
  },
  {
    version: '1.44.1',
    date: '2026-12-19',
    title: 'Subtle Default Borders & Shadows',
    changes: [
      'Default borders and shadows to Subtle across themes and relabel the full-strength preset to Standard.',
      'Hide the desktop sidebar right divider and top/sticky header borders when Borders is set to None, Minimal, or Subtle.',
    ],
  },
  {
    version: '1.44.0',
    date: '2026-12-18',
    title: 'Add & Track New Books and Series',
    changes: [
      "Added *arr-style 'Add new book' and 'Add new series' actions in global search, Search Results, and Library Manage opening a unified Add New page (Books & Series tabs) searching Audible and Hardcover",
      'Track standalone books or individual books within a series without tracking the whole series; tracked books open in Book Detail (with inline edit, remove, and external search links), merge into matching Series Detail pages, appear in Missing Released Books, Recent & Upcoming Releases, Home release shelves, and Global Search, auto-clear once acquired, and sync across servers',
      'Tracked 0-book series persist across library scans, populate Missing and Recent & Upcoming releases, appear in Type → Series and Search, participate in scheduled/batch Audible checks, and sync across servers',
    ],
  },
  {
    version: '1.43.6',
    date: '2026-12-18',
    title: 'Cross-version progress mapping',
    changes: [
      'Map playback progress across track layouts when a local offline download uses an older version than the server (e.g. multi-track MP3 vs converted single-file M4B)',
    ],
  },
  {
    version: '1.43.5',
    date: '2026-12-18',
    title: 'Fix Batch Task Results Scroll Reset',
    changes: [
      'Preserve scroll position in the expanded batch task results list (such as Merge / Convert Audio) across live progress updates instead of jumping back to the top on every tick',
    ],
  },
  {
    version: '1.43.4',
    date: '2026-12-18',
    title: 'Hide Hardcover Row Below Threshold',
    changes: [
      'Hide the Hardcover row on Book Detail for unlinked books below your configured listening threshold, while keeping it visible for linked, finished, or threshold-eligible books.',
      'Remove the unused Description field from the Series edit form and add a Cancel button alongside Save Series.',
    ],
  },
  {
    version: '1.43.3',
    date: '2026-12-18',
    title: 'Remove Selectable App Icons',
    changes: [
      'Removed the custom app icon picker from Themes, dynamic web manifest icon switching, and associated icon variant assets.',
    ],
  },
  {
    version: '1.43.2',
    date: '2026-12-18',
    title: 'Rebrand to Powerful Audiobook Server',
    changes: [
      'Updated Web PWA, login screen, settings copy, API docs, and documentation branding to Powerful Audiobook Server.',
    ],
  },
  {
    version: '1.43.1',
    date: '2026-12-18',
    title: 'Consistent Height Across All Tabbed Modals',
    changes: [
      'Use fixed desktop heights (clamped by safe-area max-h-full) in Player Settings, Schedule, and Batch Manual Match modals so switching tabs or modes never shifts modal size',
    ],
  },
  {
    version: '1.43.0',
    date: '2026-12-18',
    title: '15 New Tan, Sepia & Apple Finish Themes',
    changes: [
      'Added 9 light tan, brown, and sepia reading themes (Sepia, Mushroom, Chai Cream, Biscuit, Adobe Clay, Safari Khaki, Raw Linen, Toffee, and Almond Milk).',
      'Added 6 Apple hardware and retro finish themes (Starlight, Natural Titanium, Desert Titanium, Space Gray, Midnight Aluminum, and Bondi Blue).',
    ],
  },
  {
    version: '1.42.0',
    date: '2026-12-18',
    title: '24 New Visual Themes',
    changes: [
      'Added 16 curated themes across Editorial, Hardware, Bedtime/Low-Light, Atmospheric, Retro, and Developer categories (including Paperback, Art Deco, Bauhaus, Braun, ThinkPad, Analog Synth, Nothing Glyph, Night Vision, Fireside, Aurora, Rainy Café, Win95, Commodore, Teletext, Flexoki Dark, and Tokyo Night Day).',
      'Added 8 new gray and light brown themes (Fog, Concrete, Pewter, Basalt, Oat Milk, Caramel Latte, Kraft Paper, and Mocha Suede).',
    ],
  },
  {
    version: '1.41.10',
    date: '2026-12-18',
    title: 'Smooth Player Modal Tabs & History Clear Confirm',
    changes: [
      'Keep a single persistent modal shell mounted across Chapters, Bookmarks, and History tabs to eliminate backdrop blinking on tab switches',
      'Require confirmation before clearing Playback Position History',
    ],
  },
  {
    version: '1.41.9',
    date: '2026-12-18',
    title: 'Consistent Player Modal Height',
    changes: [
      'Use a fixed desktop height across the tabbed Chapters, Bookmarks, and Playback Position History modals so switching tabs no longer shifts the dialog or tab bar',
    ],
  },
  {
    version: '1.41.8',
    date: '2026-12-18',
    title: 'Remove Changelog Back Button',
    changes: ['Removed the redundant back button from the Changelog page header.'],
  },
  {
    version: '1.41.7',
    date: '2026-12-18',
    title: 'Remove Path Pinning & Series Audible Check Info',
    changes: [
      'Removed organize path pinning across the database, organizer API, and web UI.',
      'Added an info icon popover next to Audible Check on the series detail page.',
    ],
  },
  {
    version: '1.41.6',
    date: '2026-12-18',
    title: 'Admin Status Info Icons',
    changes: [
      "Added interactive info popovers next to Matched, Organized, Loudness, and File Metadata on book and series detail pages explaining each field's purpose and why it is shown to admins.",
    ],
  },
  {
    version: '1.41.5',
    date: '2026-12-18',
    title: 'Simplify Per-Book Audio Overrides',
    changes: [
      "Removed 'Set default' buttons from per-book override sections in the Speed and Audio/EQ player controls (manage account-wide defaults in Settings)",
    ],
  },
  {
    version: '1.41.4',
    date: '2026-12-18',
    title: 'Server DB Indexes, Scanner & Stats Scaling',
    changes: [
      'Added 21 SQLite composite, sort, and foreign-key indexes via migration 0085 and gated startup foreign_key_check to migration runs',
      'Accelerated incremental library re-scans by skipping unchanged book/track writes, reusing cached sidecars, scoping missing-track pruning, and avoiding APIC cover buffer allocation in MP3 fast-probe',
      'Pushed library counts, codec/session stats, and series stats into indexed SQL queries and switched ZIP streaming to native SIMD zlib.crc32',
    ],
  },
  {
    version: '1.41.3',
    date: '2026-12-18',
    title: 'Web Playback, Reconnect & Precache Performance',
    changes: [
      'Eliminated 10-second full-app re-renders and standby localStorage writes during active playback',
      'Debounced EQ preference saves and eliminated audio listener re-binding on track load and speed changes',
      'Added a 15-second SSE hidden grace period and coalesced library_updated reloads to prevent tab-switch request storms',
      'Lazy-loaded HomePage and trimmed/batched the Service Worker precache manifest for faster cold starts',
    ],
  },
  {
    version: '1.41.2',
    date: '2026-12-18',
    title: 'Web & Server Performance Optimizations',
    changes: [
      'Improved scrolling smoothness on Android WebView and ambient pages by eliminating permanent non-passive touch listeners and scroll-time layout thrashing',
      'Reduced CPU and battery usage during playback by eliminating wasted player modal, hidden sheet, scrubber, and inbox preview re-renders',
      'Eliminated O(N^2) database and filesystem bottlenecks in batch delete, Recycle Bin, Organizer planning, orphan cleanup, and hot cover/stream/progress API paths',
    ],
  },
  {
    version: '1.41.1',
    date: '2026-12-17',
    title: 'Soft Tinted Liquid Glass Buttons',
    changes: [
      'Restyled primary/semantic CTA buttons (such as + New Collection) and main Play/Pause buttons with Apple-style soft translucent tinted Liquid Glass, high-contrast tinted ink, and crisp optical rim highlights.',
    ],
  },
  {
    version: '1.41.0',
    date: '2026-12-17',
    title: 'Retry Cancelled & Failed Tasks',
    changes: [
      'Added a Retry button for cancelled, failed, and partially failed background tasks (including tasks interrupted by a server restart), library scans, and metadata embeds.',
      'Retrying multi-item batch jobs automatically skips already-succeeded items and dismisses the previous task notification.',
    ],
  },
  {
    version: '1.40.0',
    date: '2026-12-17',
    title: 'All Libraries for Upcoming & Recently Added',
    changes: [
      'Added the All libraries toggle in Customize Home for Upcoming Releases and Recently Added, with library badges on cross-library cards.',
      'Synced the Upcoming Releases homepage shelf with your Recent & Upcoming Releases window setting and included monitored author releases alongside series.',
    ],
  },
  {
    version: '1.39.0',
    date: '2026-12-16',
    title: 'Recently Released on Home',
    changes: [
      'Added a Recently Released shelf to the homepage showing recently published library books and monitored missing releases from your series and authors, synced with your Recent & Upcoming Releases window setting.',
      'Added Recently Released to the Customize Home modal with drag-and-drop ordering, visibility toggle, and an All libraries scope option.',
    ],
  },
  {
    version: '1.38.5',
    date: '2026-12-16',
    title: 'Fix Popover Keyboard Page Shift',
    changes: [
      'Prevent the page body from shifting upward behind the header when focusing search inputs inside the library filter popover on mobile and Android WebView',
    ],
  },
  {
    version: '1.38.4',
    date: '2026-12-16',
    title: 'Live Batch Progress Reconnect Fix',
    changes: [
      'Fixed long-running batch job cards appearing frozen in the Tasks panel after an SSE reconnect once more than 25 items had completed.',
    ],
  },
  {
    version: '1.38.3',
    date: '2026-12-16',
    title: 'Scheduled Rating Check Window',
    changes: [
      'Replaced the Only missing ratings checkbox on scheduled tasks with a Skip books checked within (days) option, matching series checks.',
      'Tracked per-book rating check timestamps so scheduled runs refresh older ratings while skipping recently checked books.',
    ],
  },
  {
    version: '1.38.2',
    date: '2026-12-16',
    title: 'Unified Folder & File Organization Panel',
    changes: [
      'Merged the separate File Organization Schema and Customize Templates cards into a single Folder & File Organization panel with a Presets / Custom Templates mode switcher.',
      'Upgraded the live preview to clearly distinguish folder paths from audio filenames and grouped custom templates under Folders and Audio Files.',
    ],
  },
  {
    version: '1.38.1',
    date: '2026-12-16',
    title: 'Grouped Series Audible Check',
    changes: [
      'Running Check Audible on selected series in grouped Library mode now checks Audible for missing released and upcoming books in addition to updating ratings for each selected book.',
    ],
  },
  {
    version: '1.38.0',
    date: '2026-12-16',
    title: 'Page Top Ambient Glow',
    changes: [
      'Added a soft cover-art blur gradient at the top of Home, Book, Series, Collection, Author, and Narrator detail pages that bleeds behind the header and fades cleanly as you scroll',
      'Added a dedicated Page top glow toggle in Themes → Style, harmonized with light/dark themes and the Home hero card',
    ],
  },
  {
    version: '1.37.0',
    date: '2026-12-15',
    title: 'AI Companion Read-Aloud',
    changes: [
      'Added Read Aloud support for AI Companion summaries, character guides, and series recaps using both on-device TTS and optional server-side Neural TTS',
    ],
  },
  {
    version: '1.36.0',
    date: '2026-12-14',
    title: 'Active Android Client Tracking',
    changes: ['Track active Android app versions server-side and display them in Admin → System'],
  },
  {
    version: '1.35.16',
    date: '2026-12-12',
    title: 'Harden auth/session, FTS5, ABS covers, hotkeys, and client job toasts',
    changes: [
      'Revoke active sessions on admin password reset, fix FTS5 schema version tracking, validate preferredVersionId, and harden OIDC/activity/author-image handling',
      'Fix CoverLightbox contrast in light themes, prevent player hotkeys from hijacking browser/button shortcuts, and fix client-only backup upload toast tracking',
    ],
  },
  {
    version: '1.35.15',
    date: '2026-12-12',
    title: 'Harden security, production Docker packaging, offline sync, and theming',
    changes: [
      'Bundle server/scripts in production Docker image so metadata embedding works in production',
      'Clear web offline IndexedDB and cover caches on sign-out/account switch and populate missing --theme-* CSS variables on 21 built-in themes',
      'Fix server user-data-sync RBAC, dangling-symlink checks, inbox path validation, backup author portraits, ABS multi-track progress, and recycled-version isolation',
    ],
  },
  {
    version: '1.35.14',
    date: '2026-12-12',
    title: 'Audit Low Hygiene, Bundle Optimization & Test Coverage',
    changes: [
      'Lazy-load heavy toast and player modals to reduce initial JS bundle size, deduplicate playback position history recording, and add missing Content-Type header on convert requests',
      'Harden server text-mode log redaction, refresh-only logout cache invalidation, /api/auth cookie scoping, cross-book version purge validation, ASIN DB index, and remote auto-sync query',
      'Order Playwright E2E smoke tests ahead of auth-rbac, add CI failure artifact uploads, and expand safe-html and download toast test coverage',
    ],
  },
  {
    version: '1.35.13',
    date: '2026-12-12',
    title: 'Fix Audio Conversion Output Directory',
    changes: [
      'Fixed audio conversion and version promotion placing single-file folder-based books (and their .versions directory) into the parent series/author folder instead of keeping them inside the book folder.',
    ],
  },
  {
    version: '1.35.12',
    date: '2026-12-12',
    title: 'Security, offline sync, player parity & CI hardening',
    changes: [
      'Hardened outbound image/OIDC URL validation, path-safety cover resolution, backup archive size/entry caps, ABS auth/route limits, subprocess timeouts, and proxy-aware audit logging',
      'Migrated inbox deletion to async background jobs and removed unused legacy synchronous client API wrappers',
      'Improved Web offline bookmark sync, pagehide offline queueing, AuthContext refresh/403 handling, and service worker /theme-init.js offline caching',
      'Added desktop long-skip feedback pill, mobile Inbox preview badges, and theme-consistent modal backdrops, shadows, and button contrast',
      'Pinned GitHub Actions and Docker base images, switched Android/E2E containers to non-root, and added Dependabot',
    ],
  },
  {
    version: '1.35.11',
    date: '2026-12-12',
    title: 'Container Format Display for Opus Versions',
    changes: [
      'Store and display the actual M4B container format badge on Opus-in-M4B audio versions and in File Info (backfilling existing converted versions while preserving genuine .opus files).',
      'Show container alongside codec and bitrate in the book detail File Info summary pill when they differ (e.g. M4B · OPUS · 56 kbps).',
    ],
  },
  {
    version: '1.35.10',
    date: '2026-12-12',
    title: 'Organize Files Layout & Path Accent Polish',
    changes: [
      'Highlight standalone file names in Organize Files source and destination paths using the theme secondary accent color.',
      'Move Organize Files action controls (library picker, Title Filters, Edit Schema, and Organize button) out of the sticky header into the page body.',
    ],
  },
  {
    version: '1.35.9',
    date: '2026-12-12',
    title: 'Confirm Permanent Delete for Recycled Audio Versions',
    changes: [
      'Require modal confirmation before permanently deleting a recycled audio version from the Book Detail Audio Versions panel.',
    ],
  },
  {
    version: '1.35.8',
    date: '2026-12-12',
    title: 'Fix Recycled Audio Version Preview Play/Pause State on Android',
    changes: [
      'Keep the Play button synced as Pause when previewing recycled audio versions (such as OPUS files) or inbox items inside the Android app by preventing native ExoPlayer state snapshots from overwriting active WebView preview playback.',
      'Prevent switching between preview items from unpausing native playback and stop active preview audio cleanly when resuming a library book.',
    ],
  },
  {
    version: '1.35.7',
    date: '2026-12-12',
    title: 'Play Preview for Recycled Audio Versions',
    changes: [
      'Add ephemeral Play/Pause preview buttons to recycled audio versions in Admin Recycle Bin and Book Detail Recycled Originals without overwriting listening progress',
    ],
  },
  {
    version: '1.35.6',
    date: '2026-12-12',
    title: 'Security, performance, and async reliability hardening',
    changes: [
      'Hardened rate limiting, OIDC CSRF protection, request body limits, ABS stream session re-verification, and non-admin path redaction',
      'Switched batch ZIP downloads to pull-driven streaming with disconnect cancellation',
      'Added instant offline native playback fast-path, isolated PlayerBar from time ticks, and moved bulk delete & Recycle Bin to async server jobs',
      'Fixed native dialog borders/shadows, reduced-motion view transitions, CI test/lint gates, and TRUST_PROXY defaults',
    ],
  },
  {
    version: '1.35.5',
    date: '2026-12-12',
    title: 'Recycled Audio Versions in Recycle Bin',
    changes: [
      'Display recycled audio versions in the Admin Recycle Bin with filtering, bulk restore/delete, Empty Bin support, and auto-purge countdowns',
      'Show retention countdown and Recycle Bin link under Book Detail Recycled Originals, and fix parent-book trash/purge edge cases',
    ],
  },
  {
    version: '1.35.4',
    date: '2026-12-12',
    title: 'Security & Offline Sync Fixes',
    changes: [
      'Block SSRF targets, redirects, and oversized payloads in user remote sync (with ALLOW_PRIVATE_REMOTE_SYNC opt-in for LAN sync)',
      'Fix PWA background sync route for offline listening sessions, IndexedDB store creation, progress race guard, and stale track retry',
      'Show live download bytes, percent, speed, and ETA in the download progress toast and header tasks badge',
    ],
  },
  {
    version: '1.35.3',
    date: '2026-12-12',
    title: 'Richer Merge / Convert Audio Toast Diagnostics',
    changes: [
      'Show live FFmpeg encoding speed, audio position, output bytes, encoding ETA, target codec/bitrate profile, and parallel Opus worker/chunk progress in the Merge / Convert Audio toast',
      'Fix completed convert result labels (.m4b container with before/after size delta) and convert job telemetry cleanup',
    ],
  },
  {
    version: '1.35.2',
    date: '2026-12-12',
    title: 'Security & performance hardening',
    changes: [
      'Validate Host/X-Forwarded-Host headers and add optional PUBLIC_URL for SSO callbacks',
      'Bind ABS session lookups to JWT subject userId',
      'Avoid high-frequency playback timer re-renders in admin and batch modals',
    ],
  },
  {
    version: '1.35.1',
    date: '2026-12-12',
    title: 'Security hardening',
    changes: [
      'Require admin role for batch delete start endpoint',
      'Add rate limiting, account lockout, and SSO-only enforcement to /abs/login',
      'Harden reverse-proxy client IP detection for rate limiting',
    ],
  },
  {
    version: '1.35.0',
    date: '2026-12-11',
    title: 'Player File Info',
    changes: [
      'Added a File Info screen to the mobile player overflow menu and desktop player bar showing codec, bitrate, sample rate, channels, loudness analysis, and track list.',
      'Persisted audio sample rate and channel count on scanned and converted tracks.',
    ],
  },
  {
    version: '1.34.0',
    date: '2026-12-11',
    title: 'Sleep timer volume fade-out',
    changes: [
      'Add configurable volume fade-out in the final seconds before the sleep timer ends (slider + custom seconds input under Sleep Timer settings)',
    ],
  },
  {
    version: '1.33.0',
    date: '2026-12-10',
    title: 'Native .opus/.ogg support & Merge/Convert Audio',
    changes: [
      'Added native .opus and .ogg audiobook format support across scanner, streaming, and inbox uploads',
      'Added Merge/Convert Audio to .m4b (AAC) or .opus with 30-second A/B quality preview and Recycle Bin safety',
    ],
  },
  {
    version: '1.32.0',
    date: '2026-12-08',
    title: 'Configurable Long-Press Skip & Smart Rewind Panel',
    changes: [
      'Moved Smart Rewind on Resume into its own collapsible panel in Playback settings',
      'Added configurable long-press jump backward and jump forward durations in Skip & Rewind',
    ],
  },
  {
    version: '1.31.1',
    date: '2026-12-08',
    title: 'Remove Panel Lock Toggles',
    changes: [
      'Removed the lock/unlock toggle and disabled-by-default fieldset from all Settings, Themes, and Admin panels so panels are immediately editable when expanded.',
    ],
  },
  {
    version: '1.31.0',
    date: '2026-12-08',
    title: 'Selectable App Icons',
    changes: [
      'Choose from 10 selectable app icons in Themes, synced per account across browser favicons, pinned web apps, and Android.',
    ],
  },
  {
    version: '1.30.0',
    date: '2026-12-08',
    title: 'Secondary Accent Support',
    changes: [
      'Add optional secondary accent (--theme-accent-2) with 20 hand-picked duotones, auto-derived companion hues, and 2-tone Chameleon cover extraction',
      'Wire downloaded and finished badges to secondary accent and add Secondary Accent picker to Custom Theme editor',
    ],
  },
  {
    version: '1.29.0',
    date: '2026-12-08',
    title: 'Theme Expansion Wave 2',
    changes: [
      'Add 15 new built-in themes across Hardware & Analog, Tactile & Editorial, Sci-Fi & Fantasy, and High-Contrast/OLED',
      'Add 3 new surface effects: dot-matrix, blueprint-grid, and film-grain',
      'Add Cover-Art Adaptive (Chameleon) mode and Circadian time-of-day auto-switching',
    ],
  },
  {
    version: '1.28.2',
    date: '2026-12-08',
    title: 'Query, Virtualization & Sync Polish',
    changes: [
      'Exclude unused JSON blobs in book listings, push matched filter to SQL, add ETag caching to authors, and paginate scan history in SQL',
      'Debounce seek progress sync, short-circuit offline sync on network errors, virtualize Series grid & Chapters modal, and lazy-load root modals',
    ],
  },
  {
    version: '1.28.1',
    date: '2026-12-08',
    title: 'Performance & Reliability Fixes',
    changes: [
      'Eliminate per-tick full-app re-renders and 10Hz download cover re-renders',
      'Start local audio resume immediately with bounded background sync',
      'Bound live batch SSE payloads, evict batch result caches, async backup cover copy, and recover stale scan runs',
    ],
  },
  {
    version: '1.28.0',
    date: '2026-12-08',
    title: '18 New Themes & Subtle Surface Effects',
    changes: [
      "Added 18 new visual themes across Retro & Neon (SynthWave '84, Cyberpunk, Pip-Boy Amber, Matrix, Game Boy DMG, Vaporwave), Atmospheric (Espresso, Kyoto Dusk, Ocean Abyss, Autumn Library, Matcha, Desert Mirage), and Terminal & IDE (Nord, Everforest Dark/Light, Ayu Mirage, Catppuccin Macchiato, Flexoki Light)",
      'Added toggleable subtle surface effects (Auto, None, CRT Scanlines, Paper Grain, Neon Glow) with an intensity slider in Theme Style',
    ],
  },
  {
    version: '1.27.0',
    date: '2026-12-08',
    title: 'Configurable Per-Tone Audio Ducking',
    changes: [
      'Added per-tone playback ducking sliders (0% off to 100% mute, default off) for Shake-to-Reset confirmation, Ending Warning, and Headset double-tap rewind tones',
      'Applied configured ducking during both live tone triggers and Preview playback',
    ],
  },
  {
    version: '1.26.1',
    date: '2026-12-08',
    title: 'Rich Sync History Details',
    changes: [
      'Added detailed, expandable User Data Sync records to the History page showing Pull & Push per-category stats, book matching breakdown, unmatched books, duration, and exact changed books/settings with direct links.',
      'Consolidated remote and scheduled auto-sync runs into a single unified History entry.',
    ],
  },
  {
    version: '1.26.0',
    date: '2026-12-08',
    title: 'Preserve & Auto-Restore Progress on Deletion',
    changes: [
      'Archive per-user playback progress, finished status, audio overrides, and bookmarks whenever a library, library folder, or individual book is deleted',
      'Automatically restore archived progress and bookmarks when matching books are scanned again later (by ASIN, ISBN, path, or title/author/duration)',
    ],
  },
  {
    version: '1.25.3',
    date: '2026-12-08',
    title: 'Sync Recycle Bin Fix',
    changes: [
      'Exclude books in the Recycle Bin from user-data sync exports so deleted books no longer appear as unmatched while preserving listening session history.',
    ],
  },
  {
    version: '1.25.2',
    date: '2026-12-08',
    title: 'Consistent Direction-Aware Sync Labels',
    changes: [
      'Aligned Auto-Sync and One-Time Remote Sync action buttons and preview apply buttons to use consistent direction-aware labels (Bi-directional Sync / Push Now / Pull Now and Apply Bi-directional Sync / Apply Push / Apply Pull) and matching direction icons.',
    ],
  },
  {
    version: '1.25.1',
    date: '2026-12-08',
    title: 'Production Android APK Sideloading',
    changes: [
      'Enabled the Android APK sideload download link and live update watcher in production whenever ANDROID_APK_PATH is configured.',
    ],
  },
  {
    version: '1.25.0',
    date: '2026-12-08',
    title: 'Bi-directional Smart Merge Auto-Sync',
    changes: [
      'Added saved remote server connection with encrypted revocable session tokens (no saved passwords) in Settings → Data Sync.',
      'Added scheduled Bi-directional Smart Merge auto-sync (every 15m to daily) with 1-click Preview Sync, Sync Now, last-sync status, and automatic pause on session revocation.',
      'Added Bi-directional Smart Merge support to one-off Server-to-Server Sync.',
    ],
  },
  {
    version: '1.24.2',
    date: '2026-12-08',
    title: 'Fix Password Autofill for Username',
    changes: [
      'Render native input elements for credential autofill fields (such as username) in ClearableInput so Google Password Manager and other browser password managers autofill both username and password.',
    ],
  },
  {
    version: '1.24.1',
    date: '2026-12-08',
    title: 'Mobile Data Sync Preview Layout',
    changes: [
      'Improved Data Sync preview and summary cards on mobile with stacked per-category rows, single-line status badges, readable unmatched book paths, and full-width mobile action buttons.',
    ],
  },
  {
    version: '1.24.0',
    date: '2026-12-07',
    title: 'User Data Sync (Dev ↔ Prod)',
    changes: [
      'Added Settings → Data Sync to sync personal metadata (progress, listens, settings, themes, bookmarks, history, collections, notes) between Audiobook Server instances.',
      'Added Direct Server-to-Server Push/Pull sync and Portable JSON Export/Import with dry-run previews, category toggles, and Smart Merge vs. Overwrite modes.',
      'Added cross-instance book matching by audio fingerprint, relative path, ASIN/ISBN, and title/author.',
    ],
  },
  {
    version: '1.23.3',
    date: '2026-12-07',
    title: 'Fix downloaded book playback timeout when switching books',
    changes: [
      'Prevent active offline audio blob URLs from being revoked prematurely when playback speed, volume, or mute state changes across book switches.',
      'Pause and detach the audio element before revoking previous blob URLs, guard concurrent playBook calls against races, and bound pre-switch progress flushes so switching downloaded books starts promptly.',
    ],
  },
  {
    version: '1.23.2',
    date: '2026-12-07',
    title: 'Task toast start timestamps',
    changes: [
      'Show the date and time each task was started on all toast cards (batch jobs, scans, embeds, uploads, and downloads)',
    ],
  },
  {
    version: '1.23.1',
    date: '2026-12-07',
    title: 'Downloads page navigation & delete confirmation',
    changes: [
      'Restricted Downloads page series and book detail navigation to clicking the cover art so tapping titles or series rows no longer navigates away accidentally.',
      'Replaced inline delete button confirmations on the Downloads page with a confirmation modal for both single-book and series downloads.',
    ],
  },
  {
    version: '1.23.0',
    date: '2026-12-07',
    title: 'Richer Activity History Across All Categories',
    changes: [
      'Enriched activity logging for jobs, scheduled tasks, Hardcover sync, backups, playback milestones, book edits, chapters, auth/SSO, transfers, and HTTP audit requests (with secret redaction).',
      'Upgraded History details panel with category-specific cards, formatted field diffs, filterable/searchable job item lists, and an automatic fallback details grid so every tracked field is visible.',
    ],
  },
  {
    version: '1.22.1',
    date: '2026-12-07',
    title: 'Collapsible & Lockable Themes Panels',
    changes: [
      'Converted the Surface & Style and Color Theme panels on the Themes page to the shared collapsible, lock-by-default SettingsPanel style matching Settings and Admin.',
    ],
  },
  {
    version: '1.22.0',
    date: '2026-12-07',
    title: 'Themes Page Cleanup & Collapsible Panels',
    changes: [
      'Replaced the nested theme tabs and custom collapsible cards on Themes with top-level SegmentedTabs (Dark, Light, Custom, Surface & Style) synced with ?tab= URL state.',
      'Unified every Themes section under collapsible, lock-by-default SettingsPanel headers with live summary pills matching Settings and Admin.',
    ],
  },
  {
    version: '1.21.1',
    date: '2026-12-07',
    title: 'Collection detail UI polish',
    changes: [
      'Removed the Play First button from the collection detail header.',
      'Added a confirmation modal before removing an individual book from a collection.',
    ],
  },
  {
    version: '1.21.0',
    date: '2026-12-07',
    title: 'Admin Page Cleanup & Collapsible Panels',
    changes: [
      'Consolidated Admin into 6 balanced tabs (Libraries, Scans, Backups, Users, Recycle Bin, System) with backward-compatible URL redirects for ?tab=helpers, ?tab=schedules, and ?tab=logs.',
      'Unified every Admin section under collapsible SettingsPanel headers with live summary pills, lock-by-default editing protection on configuration panels, and unlocked read-only inspection panels.',
    ],
  },
  {
    version: '1.20.2',
    date: '2026-12-07',
    title: 'Downloads Search Box Sizing',
    changes: [
      'Fixed the Downloads page search box collapsing vertically by adding vertical padding and minimum height matching adjacent toolbar controls.',
    ],
  },
  {
    version: '1.20.1',
    date: '2026-12-07',
    title: 'Server log retention info',
    changes: [
      'Added a clickable info icon in Admin Server Logs explaining the 2,000-entry in-memory ring buffer and restart behavior.',
    ],
  },
  {
    version: '1.20.0',
    date: '2026-12-07',
    title: 'Richer Scan History & Clickable Activity Rows',
    changes: [
      'Expanded scan history with full timing breakdowns, book/track/filesystem stats, per-library summaries, update reason filters, and per-book field diffs.',
      'Made every History activity row clickable across its entire header to expand or collapse details.',
    ],
  },
  {
    version: '1.19.8',
    date: '2026-12-07',
    title: 'Unified Collection Detail Header',
    changes: [
      'Consolidated the Collection detail page into a single sticky toolbar, removing the overlapping double header and duplicate book count',
    ],
  },
  {
    version: '1.19.7',
    date: '2026-12-07',
    title: 'Unlock Desktop Volume Slider',
    changes: [
      'Removed the lock toggle from the desktop web player volume slider so volume can be adjusted directly.',
    ],
  },
  {
    version: '1.19.6',
    date: '2026-12-07',
    title: 'Desktop sidebar above player bar',
    changes: [
      'Keep the desktop sidebar expand/collapse button above the audio player bar and allow the navigation list to scroll independently on shorter viewports.',
    ],
  },
  {
    version: '1.19.5',
    date: '2026-12-07',
    title: 'Backups Default Option',
    changes: ["Defaulted the 'Include cover art' checkbox on Admin → Backups to unchecked."],
  },
  {
    version: '1.19.4',
    date: '2026-12-07',
    title: 'Center Settings Lock Icons',
    changes: [
      'Centered the lock toggle button inside its right-hand header slot in Settings panels with symmetric padding and a subtle divider, and gave slider lock buttons fixed square dimensions.',
    ],
  },
  {
    version: '1.19.3',
    date: '2026-12-07',
    title: 'Right-Side Slider & Panel Locks',
    changes: [
      'Moved the lock icon to the right side of every slider across Web (Settings, Player Speed, Volume, EQ, Sleep Timer, and Themes).',
      'Added a lock/unlock toggle on the right side of every Settings panel header, locked by default on page load.',
    ],
  },
  {
    version: '1.19.2',
    date: '2026-12-07',
    title: 'Scrollable toast bottom padding',
    changes: [
      'Add extra bottom padding to scrollable toast detail lists and the Tasks tray popover, and prevent expanded toast cards from flex-shrinking inside the tray',
    ],
  },
  {
    version: '1.19.1',
    date: '2026-12-07',
    title: 'Hardcover Sync Reliability & Live Diagnostics',
    changes: [
      'Added a 15-second per-request timeout, cancellable retries for transient network errors (such as ECONNREFUSED/timeouts), and fewer redundant edition lookups during Hardcover auto-matching.',
      'Streamed live per-step stages, slow-response heartbeats, retry countdowns, and book throughput to the Sync to Hardcover toast.',
    ],
  },
  {
    version: '1.19.0',
    date: '2026-12-07',
    title: 'Collapsible Settings Panels & Slider Locks',
    changes: [
      'Unified all Settings tabs under collapsible panels with status headers that start collapsed on page load.',
      'Added a lock/unlock toggle to every slider on the Settings page, always locked by default to prevent accidental drags while scrolling.',
    ],
  },
  {
    version: '1.18.25',
    date: '2026-12-07',
    title: 'Cleaner Sleep Timer Settings',
    changes: [
      'Reorganized the Sleep Timer settings tab into clear Shake to Reset and Ending Warning cards with collapsible sub-controls, inline Preview buttons next to sound presets, and collapsible custom duration inputs.',
    ],
  },
  {
    version: '1.18.24',
    date: '2026-12-07',
    title: 'Cross-platform player parity across Desktop Web, Mobile Web & Android',
    changes: [
      'Add Player Settings button to Desktop PlayerBar, show active sleep timer on Mobile Mini-Player, align sleep timer presets (5–60m), and fix Mobile Sound active highlight',
    ],
  },
  {
    version: '1.18.23',
    date: '2026-12-07',
    title: 'Web UI polish: history, full-row click targets, toolbars & view modes',
    changes: [
      'Push browser history entries for Changelog tabs and library/narrator filter & sort changes, and guard the backup restart overlay with hardware Back handling',
      'Make Author, Narrator, and Library table rows and Book Chapters/Metadata accordion headers full-row click targets',
      'Standardize toolbar ordering, Manage menu sections, compact table-fixed layouts, mobile safe-area/touch controls, and Grid/List + CardSizeStepper views on Series and Collection detail pages',
    ],
  },
  {
    version: '1.18.22',
    date: '2026-12-07',
    title: 'Live batch progress telemetry, async cleanup/restore jobs & unified BatchJobToast',
    changes: [
      'Stream live embedder bytes/percent during batch embed and stage updates across Audible & sidecar batch jobs',
      'Add async 202 Accepted job endpoints for backup restore, batch delete, recycle-bin restore/delete, inbox delete, and missing-items purge',
      'Route loudness analysis, Audible series check, backup restore/upload progress, schedule runs, and missing-items purge through BatchJobToast',
    ],
  },
  {
    version: '1.18.21',
    date: '2026-12-07',
    title: 'Harden offline auth, audio handle release, path safety & sidecar sync',
    changes: [
      'Prevent forced web sign-out when token refresh or session checks hit transient network errors',
      'Release active audio handles before embedding metadata, deleting library files, or applying Audible embeds',
      'Harden server filesystem symlink/path containment, wrap multi-step DB updates in transactions, and sync sibling metadata.json sidecars on entity casing changes',
    ],
  },
  {
    version: '1.18.20',
    date: '2026-12-07',
    title: 'Android Hard-Refresh Bottom Chrome Sync',
    changes: [
      'Synchronously bootstrap native Android inset and bottom chrome height CSS variables before first paint so content behind the transparent mini-player and bottom nav bar renders alongside the main body on hard refresh.',
      'Make bottom-of-viewport Home shelves load eagerly alongside top content without a fade-in delay.',
    ],
  },
  {
    version: '1.18.19',
    date: '2026-12-07',
    title: 'Smooth Library Scrolling',
    changes: [
      'Fixed jumping and jerking when scrolling slowly on the Library page (web and Android) by measuring actual rendered row heights, disabling conflicting scroll anchoring on virtualized containers, and eliminating per-pixel re-renders during scroll.',
    ],
  },
  {
    version: '1.18.18',
    date: '2026-12-07',
    title: 'Device-Type Theme Sync',
    changes: [
      'Sync visual theme and theme style separately for Android and Web clients while keeping custom themes shared across all devices',
    ],
  },
  {
    version: '1.18.17',
    date: '2026-12-07',
    title: 'Header Tasks Button Sizing',
    changes: [
      'Matched the header Tasks button height, corner radius, padding, and text size to the Scan and User buttons.',
    ],
  },
  {
    version: '1.18.16',
    date: '2026-12-07',
    title: 'History: Rename Milestones filter to Listening',
    changes: [
      'Renamed the playback activity category label in History from Milestones to Listening.',
    ],
  },
  {
    version: '1.18.15',
    date: '2026-12-07',
    title: 'Catch up missed scheduled tasks on startup',
    changes: [
      'Scheduled tasks whose run time was missed during a brief server restart (within 15 minutes) now run immediately on startup instead of being skipped until the next scheduled occurrence',
    ],
  },
  {
    version: '1.18.14',
    date: '2026-12-07',
    title: 'Reload & Blink Cause Diagnostics',
    changes: [
      'Added an opt-in Reload & Blink Cause Diagnostics toggle in Settings → Display (stored per device) that shows a toast identifying the cause of page reloads or Android WebView resume blinks (OS renderer kill, Activity recreation, surface redraw timeout, Vite full-reload, or chunk recovery).',
    ],
  },
  {
    version: '1.18.13',
    date: '2026-12-07',
    title: 'Simplify Border & Shadow Controls',
    changes: [
      'Removed the Border strength and Shadow intensity sliders from Surface & Style controls, keeping the preset selectors and Shadow tint options.',
    ],
  },
  {
    version: '1.18.12',
    date: '2026-12-07',
    title: 'Collapsible Themes Panel',
    changes: [
      'Made the Color Theme selection panel on the Themes page collapsible to match Surface & Style.',
      'Persisted the expanded/collapsed state of both Surface & Style and Color Theme panels across sessions.',
    ],
  },
  {
    version: '1.18.11',
    date: '2026-12-07',
    title: 'Minimal mobile player header',
    changes: [
      'Decluttered the mobile Now Playing header by removing the status pill and book clock rows above the cover art, moving offline download into a compact top-bar icon and overflow menu',
      'Added unified book remaining time and percentage centered beneath the scrubber to match Android',
    ],
  },
  {
    version: '1.18.10',
    date: '2026-12-07',
    title: 'Fix mobile player Sound drawer overlap',
    changes: [
      'Fixed mobile web Now Playing header text overlapping the book title when scrolling or opening Sound, Speed, or Sleep controls',
      'Moved mobile web Speed, Sound, and Sleep panels into a bottom-sheet overlay so opening them no longer pushes the player upward',
    ],
  },
  {
    version: '1.18.9',
    date: '2026-12-07',
    title: 'Clean Multi-Track Chapters & From Tracks Generator',
    changes: [
      "Added a one-click 'From Tracks' button in the Chapter Editor for multi-file audiobooks to generate Chapter 1, Chapter 2, ... entries from track start times",
      'Automatically cleans multi-track fallback chapter titles by ignoring repeated book-title ID3 tags and stripping shared filename prefixes/suffixes',
    ],
  },
  {
    version: '1.18.8',
    date: '2026-12-07',
    title: 'Surface & Style Pill Layout',
    changes: [
      'Moved custom Surface & Style summary pills on the Themes page onto their own full-width row below the section subtitle.',
    ],
  },
  {
    version: '1.18.7',
    date: '2026-12-07',
    title: 'Single-row sticky Search header',
    changes: [
      'Move Search category filter pills out of the sticky toolbar into the scrollable page body so the sticky Search header stays one row tall',
    ],
  },
  {
    version: '1.18.6',
    date: '2026-12-07',
    title: 'Fallback from truncated chapter metadata',
    changes: [
      'Fell back to full-book scrubber mode when stub or truncated chapter metadata ends before the current playback position',
    ],
  },
  {
    version: '1.18.5',
    date: '2026-12-07',
    title: 'Surface & Style UI Fixes',
    changes: [
      'Replaced the single Surface & Style summary pill on the Themes page with compact accent-tinted chips so custom themes with dark borders no longer show a solid black pill.',
      'Fixed missing track bars on the Border strength, Shadow intensity, and Ambient glow sliders.',
    ],
  },
  {
    version: '1.18.4',
    date: '2026-12-07',
    title: 'Unboxed book detail hero',
    changes: [
      'Removed the bordered card container and blurred backdrop around the cover, actions, and metadata on the book detail page',
    ],
  },
  {
    version: '1.18.3',
    date: '2026-12-07',
    title: 'Fix mobile player expand flash',
    changes: [
      'Eliminate the 1-frame flash of underlying page content when the mobile web mini player finishes expanding to full screen',
    ],
  },
  {
    version: '1.18.2',
    date: '2026-12-07',
    title: 'Frosted translucent chrome bars',
    changes: [
      'Applied unified frosted-glass translucency to the player bar, mobile bottom navigation bar, app header, and sticky toolbars',
      "Added a synced WebView backdrop-blur glass plate for the Android app's overlaid native bottom chrome",
    ],
  },
  {
    version: '1.18.1',
    date: '2026-12-07',
    title: 'Compact Single-Row Page Headers',
    changes: [
      'Moved count, duration, and search summary text out of sticky headers to the top of the page body',
      'Fitted page titles and toolbar controls onto a single row across Library, Authors, Narrators, Search, and detail views',
    ],
  },
  {
    version: '1.18.0',
    date: '2026-12-07',
    title: 'Theme Surface & Elevation Controls',
    changes: [
      'Added global Surface & Style controls on the Themes page to customize borders (None, Minimal, Subtle, Default + strength slider), shadows (intensity + neutral/accent/custom tint), corner radius, and ambient glow across all built-in and custom themes.',
      'Added per-custom-theme surface & elevation overrides in the Custom Theme Editor with instant live preview and cross-device sync.',
    ],
  },
  {
    version: '1.17.0',
    date: '2026-12-07',
    title: 'Dockable Task Toasts',
    changes: [
      'Added a Minimize action to floating background job toasts so running or finished tasks can be tucked into a compact Tasks button in the header without cancelling or dismissing them.',
      'Added a header Tasks popover with a live progress ring, error indicator, and pop-out toggle to inspect or manage background jobs anytime.',
    ],
  },
  {
    version: '1.16.0',
    date: '2026-12-07',
    title: 'Dedicated Themes Page',
    changes: [
      'Added a dedicated Themes page (/themes) with Dark, Light, and Custom theme selection, URL tab history, and the custom theme editor.',
      'Added a Themes link between Settings and Admin in the user menu and replaced the inline picker in Settings → Display with a quick link card.',
    ],
  },
  {
    version: '1.15.1',
    date: '2026-12-07',
    title: 'Compact Mobile Library Menu',
    changes: [
      'Matched the mobile library switcher dropdown width, padding, typography, and icon sizing to desktop and other header menus.',
    ],
  },
  {
    version: '1.15.0',
    date: '2026-12-07',
    title: 'Coding & Terminal Themes',
    changes: [
      'Added 16 popular coding terminal, editor, and IDE themes (12 dark including Dracula, Tokyo Night, Catppuccin Mocha, Gruvbox Dark, One Dark, Monokai Pro, Solarized Dark, GitHub Dark, Rosé Pine, Kanagawa, VS Code Dark+, and Phosphor Terminal, plus 4 light: Catppuccin Latte, Gruvbox Light, GitHub Light, and Rosé Pine Dawn)',
      'Organized Settings visual themes and the custom-theme preset picker into Classic and Terminal & IDE subsections within the Dark and Light tabs',
    ],
  },
  {
    version: '1.14.2',
    date: '2026-12-07',
    title: 'Full-Row Click Targets',
    changes: [
      'Expanded clickable hit areas across folder browser rows, library rows, audio track folders, bookmarks, history headers, series folders, saved accounts, and the mobile mini-player so clicking anywhere on a row works reliably.',
    ],
  },
  {
    version: '1.14.1',
    date: '2026-12-07',
    title: 'Hardcover External Links',
    changes: [
      'Added Hardcover to the external Links dropdown across book, series, and inbox views',
    ],
  },
  {
    version: '1.14.0',
    date: '2026-12-07',
    title: 'Sidecar Loudness Persistence',
    changes: [
      'Store and restore EBU R128 loudness measurements (integratedLufs, truePeakDb, lra, analyzedAt) in metadata.json sidecars across scans and loudness analysis jobs',
      'Expand Admin → Libraries → Sync Sidecars… to backfill both match status and loudness data with selectable scope',
    ],
  },
  {
    version: '1.13.2',
    date: '2026-12-07',
    title: 'Remove link underlines',
    changes: [
      'Removed resting and hover underlines from links and inline text action buttons across the web UI',
    ],
  },
  {
    version: '1.13.1',
    date: '2026-12-07',
    title: 'Persist completed toasts',
    changes: [
      'Keep finished job, scan, embed, download, and upload toasts visible across page reloads until explicitly dismissed.',
    ],
  },
  {
    version: '1.13.0',
    date: '2026-12-07',
    title: 'Sidecar Match Status Backfill',
    changes: [
      'Add Sync Sidecars (metadata.json) batch action under Admin → Libraries to backfill match status (matchedSource, matchedMethod, matchedAt) for already-matched books',
      'Count matchedSource-only sidecar matches in Library Stats and format iTunes, Google Books, Open Library, and region-scoped Audible source labels cleanly',
    ],
  },
  {
    version: '1.12.0',
    date: '2026-12-07',
    title: 'Live diagnostics drawers across all toasts',
    changes: [
      'Click any running or completed toast (batch jobs, backups, embeds, downloads, uploads) to inspect live stage, ETA, active file/track, and transfer throughput',
      'Allow expanding server batch jobs even while running before the first item completes',
    ],
  },
  {
    version: '1.11.0',
    date: '2026-12-07',
    title: 'Live scan diagnostics drawer',
    changes: [
      'Click the library scan toast (or expand chevron) while scanning to inspect active workers, per-book stages, track progress, ETA, and slow-book durations',
      'Stream live folder and file counts during the directory discovery phase',
    ],
  },
  {
    version: '1.10.17',
    date: '2026-12-07',
    title: 'Fix scan progress reporting on large libraries',
    changes: [
      'Keep scan toast counts synced with newly scanned books via trailing-edge progress updates',
      'Prioritize finishing in-progress multi-track books so #/total advances steadily',
      'Show accurate sub-1% scan progress and exclude directory discovery time from books/min rate',
    ],
  },
  {
    version: '1.10.16',
    date: '2026-12-07',
    title: 'Library Modal & Organization Schema Polish',
    changes: [
      'Prevented accidental closing of the New/Edit Library modal when clicking outside the dialog and widened the modal for better readability.',
      'Redesigned the File Organization Schema editor with visual preset cards, an upfront live preview, and a collapsible Customize Templates section with on-demand variable pickers.',
    ],
  },
  {
    version: '1.10.15',
    date: '2026-12-07',
    title: 'Simplify Library Metadata & Display Settings',
    changes: [
      'Removed the Audio File Tags First scan priority option so metadata.json always takes precedence over embedded audio tags',
      'Removed the Show subtitle under title on book detail page library setting',
    ],
  },
  {
    version: '1.10.14',
    date: '2026-12-07',
    title: 'Disable public registration by default',
    changes: [
      'Closed new user registration by default after the first admin user is created (re-enable anytime in Admin → Users or via ALLOW_REGISTRATION=true)',
    ],
  },
  {
    version: '1.10.13',
    date: '2026-12-06',
    title: 'Playback History Play & Pause',
    changes: [
      'Record Play and Pause events in Playback Position History alongside seek, skip, and chapter jumps',
      'Refresh playback position history from the server when opening the modal',
    ],
  },
  {
    version: '1.10.12',
    date: '2026-12-06',
    title: 'Author detail header cleanup',
    changes: [
      "Removed redundant series count above author description and updated finished label to '<N> books finished'",
    ],
  },
  {
    version: '1.10.11',
    date: '2026-12-06',
    title: 'Open full-res cover externally on Android',
    changes: [
      'Route the CoverLightbox open-original button through the Android native image viewer bridge while keeping new-tab behavior on web browsers',
    ],
  },
  {
    version: '1.10.10',
    date: '2026-12-06',
    title: 'Fix Android bottom bar and mini-player blink on pull-to-refresh',
    changes: [
      'Stop hiding native Android bottom chrome during Sidebar unmount/remount so pull-to-refresh reloads only the WebView without blinking the menu or mini-player',
      'Deduplicate identical native nav state sync payloads and explicitly hide native chrome only when signed out or in desktop/web-player mode',
    ],
  },
  {
    version: '1.10.9',
    date: '2026-12-06',
    title: 'Tabbed Visual Theme Picker',
    changes: [
      'Organized Visual themes in Settings into Dark, Light, and Custom tabs with item counts and an active-theme indicator dot.',
      "Replaced the plain 'Start from preset' dropdown in the Custom theme editor with a visual swatch picker grouped by Dark and Light presets.",
    ],
  },
  {
    version: '1.10.8',
    date: '2026-12-06',
    title: 'Square web mini-player sheet corners',
    changes: [
      'Remove rounded top corners during mobile web player expand/collapse transitions so corners stay square throughout.',
    ],
  },
  {
    version: '1.10.7',
    date: '2026-12-06',
    title: 'Full reload on Android pull-to-refresh',
    changes: [
      'Always reload the WebView on Android pull-to-refresh so the latest web version is loaded immediately',
    ],
  },
  {
    version: '1.10.6',
    date: '2026-12-06',
    title: 'More Light & Mid-Tone Visual Themes',
    changes: [
      'Added 4 mid-tone themes between dark and light: Slate Dusk, Warm Taupe, Overcast, and Sandstone',
      'Added 4 new light themes: Lavender Cloud, Coastal Breeze, Solarized Cream, and Nordic Snow',
    ],
  },
  {
    version: '1.10.5',
    date: '2026-12-06',
    title: 'Fix mobile player cover shadow clipping',
    changes: [
      'Prevent the mobile Now Playing cover art shadow and ambient glow from clipping along the top edge above the artwork.',
    ],
  },
  {
    version: '1.10.4',
    date: '2026-12-06',
    title: 'Fix header button dark flash on initial load',
    changes: [
      'Suppress CSS transitions during theme changes so header buttons snap to the active theme in the same frame as the rest of the page, and preserve the stored visual theme fallback when reading preferences.',
    ],
  },
  {
    version: '1.10.3',
    date: '2026-12-06',
    title: 'Eliminate mobile mini-player expand shadow pop-in',
    changes: [
      'Matched cover drop shadow and border ring on the flying cover morph layer so there is no pop-in at 100% expansion',
      "Pre-extracted the active book's ambient cover palette while minimized so the ambient backdrop and glow are ready before expanding",
    ],
  },
  {
    version: '1.10.2',
    date: '2026-12-06',
    title: 'Hide Narrators Menu Count',
    changes: ['Remove the count badge from the Narrators navigation item on mobile and desktop'],
  },
  {
    version: '1.10.1',
    date: '2026-12-06',
    title: 'Search Results Series Ordering',
    changes: [
      'Move the Series filter pill next to Books and place Series results directly below Books on the Search page',
    ],
  },
  {
    version: '1.10.0',
    date: '2026-12-06',
    title: 'Visual Atmosphere, Typography & Loading Polish',
    changes: [
      'Add ambient cover backdrop on Book Detail and animated cover-palette aura on Mobile Now Playing',
      'Self-host Inter Variable font with offline caching, tabular numerals, layout-matching skeleton loaders, overlay entrance motion, and / or Ctrl+K global search shortcut',
    ],
  },
  {
    version: '1.9.10',
    date: '2026-12-06',
    title: 'Theme & Light-Mode Visual Polish',
    changes: [
      'Fix light-mode semantic badge, alert, and heatmap contrast across all themes',
      'Theme player sliders, chapter chips, stats trend chart, author placeholders, and scan modal',
    ],
  },
  {
    version: '1.9.9',
    date: '2026-12-06',
    title: 'Homepage back-navigation scroll restoration',
    changes: [
      'Restore homepage scroll position reliably on browser Back with post-paint verification and body/document resize observation',
      'Cache homepage collections locally to prevent pinned-collection layout shifts on remount',
    ],
  },
  {
    version: '1.9.8',
    date: '2026-12-06',
    title: 'Series View All Group Series',
    changes: [
      'Clicking View all on the Home page Series shelf now opens the Library page with Group series enabled',
    ],
  },
  {
    version: '1.9.7',
    date: '2026-12-06',
    title: 'Blink-free Android pull-to-refresh',
    changes: [
      'Refresh active library and page data in place instead of reloading the WebView document',
    ],
  },
  {
    version: '1.9.6',
    date: '2026-12-06',
    title: 'Restore FadeCurtain page transitions',
    changes: [
      'Restore FadeCurtain overlay in PageTransition to prevent Android WebView full-window flashes',
    ],
  },
  {
    version: '1.9.5',
    date: '2026-12-06',
    title: 'Simplify page transitions',
    changes: ['Replace solid-color FadeCurtain overlay with lightweight CSS fade-in animation'],
  },
  {
    version: '1.9.4',
    date: '2026-12-06',
    title: 'Up Next Library Filter',
    changes: [
      'Added an Up Next status filter to the Library page matching the homepage Up Next shelf',
      'Updated the homepage Up Next shelf link to open the filtered Up Next view with total count',
    ],
  },
  {
    version: '1.9.3',
    date: '2026-12-06',
    title: 'Fix stalled import & batch progress',
    changes: [
      'Added SSE heartbeat liveness watchdog and clean server shutdown stream termination so silent disconnects self-heal automatically',
      'Added lightweight fallback polling for active server batch jobs (including Inbox imports) and library scans when SSE is quiet or disconnected',
      'Populated the first book title immediately on Inbox import start and surfaced live stage text in the Inbox import banner',
    ],
  },
  {
    version: '1.9.2',
    date: '2026-12-06',
    title: 'Fix inbox scan multi-stage progress freeze',
    changes: [
      'Allow frontend batch progress merging to accept multi-stage jobs when completedBooks resets on a forward stage transition',
      'Emit Audible quick-match completions before releasing the concurrency limiter slot so SSE throttling never drops progress counts',
    ],
  },
  {
    version: '1.9.1',
    date: '2026-12-06',
    title: 'Safe SQLite migrations',
    changes: [
      'Disabled SQLite foreign-key cascades outside migration transactions to prevent table-rebuild migrations from clearing user data',
    ],
  },
  {
    version: '1.9.0',
    date: '2026-12-06',
    title: 'OpenID Connect (OIDC) SSO',
    changes: [
      'Added multi-provider OpenID Connect (OIDC) SSO with presets for Google, Pocket ID, Authentik, and Generic OIDC',
      'Added Admin UI for SSO provider management, OIDC discovery testing, per-provider access policies, and optional local login hiding',
      'Added admin user creation with SSO-only (passwordless) accounts and linked identity management',
    ],
  },
  {
    version: '1.8.5',
    date: '2026-12-06',
    title: 'Fix inbox scan progress stall',
    changes: [
      'Transition inbox scan progress immediately to Matching on Audible once audio probing finishes instead of appearing stuck on the second-to-last book',
      'Ensure final phase completion updates bypass the 150ms SSE telemetry throttle',
    ],
  },
  {
    version: '1.8.4',
    date: '2026-12-06',
    title: 'Fix series cover collages & active card highlight',
    changes: [
      'Fixed black quadrants in FFmpeg-generated series cover collages by switching to xstack with normalized timestamps and pixel formats, and busted cached collage URLs',
      'Removed the amber highlight ring around collapsed series cards when a book is loaded in the player',
    ],
  },
  {
    version: '1.8.3',
    date: '2026-12-06',
    title: 'Confirm before unpinning collections',
    changes: [
      'Add a confirmation modal before unpinning collections from Home to prevent accidentally losing their Home layout position',
    ],
  },
  {
    version: '1.8.2',
    date: '2026-12-06',
    title: 'Mobile player viewport fit',
    changes: [
      'Fit the mobile fullscreen player without vertical scrolling when a browser address bar is visible by tracking visualViewport height and scaling cover and spacing on compact viewports',
    ],
  },
  {
    version: '1.8.1',
    date: '2026-12-06',
    title: 'Single-line mobile shelf headers',
    changes: [
      "Use a compact 'Up Next' heading on mobile while keeping 'Up Next in Your Series' on desktop",
      'Hide horizontal shelf scroll arrows on mobile and keep shelf action links on a single line',
    ],
  },
  {
    version: '1.8.0',
    date: '2026-12-06',
    title: 'Customizable Home Layout & Pinned Collections',
    changes: [
      'Added Customize Home modal with drag-and-drop and arrow reordering, visibility toggles for all sections (including Hero Spotlight and Listening Pulse), and Reset to Default',
      'Added ability to pin collections as horizontal shelves on the Home page from Customize Home, Collections, and Collection Detail pages',
      'Synced Home layout preferences per user across devices via /api/preferences',
    ],
  },
  {
    version: '1.7.5',
    date: '2026-12-06',
    title: 'Remove card play buttons',
    changes: [
      'Remove the lower-right play/pause button overlay from all book and series cards across the app',
    ],
  },
  {
    version: '1.7.4',
    date: '2026-12-06',
    title: 'Fix CSP inline script & series collage route',
    changes: [
      "Externalize theme preload script to /theme-init.js to satisfy strict CSP script-src 'self'",
      'Fix GET /api/books/series-collage route precedence so it is not shadowed by GET /api/books/{id}',
    ],
  },
  {
    version: '1.7.3',
    date: '2026-12-06',
    title: 'Prevent dropdown preload reloads',
    changes: [
      'Prevent speculative route preloads (such as opening the account menu) from triggering a full-page reload when an app update is pending',
    ],
  },
  {
    version: '1.7.2',
    date: '2026-12-06',
    title: 'Mobile Navigation Update',
    changes: [
      'Swapped Collections and Downloads in the mobile navigation menu (Collections in bottom bar, Downloads in More sheet)',
    ],
  },
  {
    version: '1.7.1',
    date: '2026-12-06',
    title: 'Chapter Editor Safe-Area Fix',
    changes: [
      'Added --safe-inset-top padding to the Chapter Editor modal backdrop so it no longer overlaps the Android status bar on mobile.',
    ],
  },
  {
    version: '1.7.0',
    date: '2026-12-06',
    title: 'Collections / Shelves',
    changes: [
      'Added personal and admin-shared Collections / Shelves with cover collages, reordering, and Book Detail shelf management',
    ],
  },
  {
    version: '1.6.0',
    date: '2026-12-06',
    title: 'Zero-Config Docker Deployment',
    changes: [
      'Auto-generate and persist JWT_SECRET in /data/.jwt-secret when omitted',
      'Add COOKIE_SECURE=auto mode to automatically detect HTTP vs HTTPS (including reverse proxies) for auth cookies and HSTS',
      'Add standalone compose.release.yml, self-hosting guide, and GHCR Docker publish workflow for chaptr-io',
    ],
  },
  {
    version: '1.5.7',
    date: '2026-12-06',
    title: 'Grouped Series Progress & Now Playing',
    changes: [
      'Show weighted in-progress bars, active book progress labels, and Playing/Paused state on grouped series cards and list rows',
    ],
  },
  {
    version: '1.5.6',
    date: '2026-12-06',
    title: 'Grouped Library Header Counts',
    changes: [
      'Show series and standalone breakdown alongside total book count in the Library header when Group Series is enabled',
    ],
  },
  {
    version: '1.5.5',
    date: '2026-12-06',
    title: 'Faster Authors & Narrators Pages',
    changes: [
      'Cached Authors and Narrators lists locally for instant startup hydration and prioritized fetching when landing directly on those pages',
      'Slimmed GET /api/authors payloads by omitting full bios (replaced with hasBio) and scoping series lookups to accessible books',
      'Added resized thumbnail variants (?size=thumb|small) for author portraits on grid and list views',
      'Deferred duplicate-author and duplicate-narrator detection until the admin Manage menu or Merge modal is opened',
    ],
  },
  {
    version: '1.5.4',
    date: '2026-12-06',
    title: 'Fix Cover Image Flash on Refresh',
    changes: [
      'Prevented missing-image placeholder icon from flashing briefly on Library page refresh before cover images finish loading',
    ],
  },
  {
    version: '1.5.3',
    date: '2026-12-06',
    title: 'Faster Library Page Loading',
    changes: [
      'Added lightweight /api/books/org-status endpoint so navigating to Library no longer reloads the entire library for admins',
      'Pushed SQL-level LIMIT/OFFSET pagination into GET /api/books and enabled progressive first-page rendering for large libraries',
      'Consolidated LibraryPage memo passes and deferred home snapshot caching off the initial render path',
    ],
  },
  {
    version: '1.5.2',
    date: '2026-12-06',
    title: 'Faster Home Page Loading',
    changes: [
      'Omit book and series descriptions from SQLite queries when loading compact Home lists and eliminate an N+1 unmonitored-keys query in /api/series',
      'Add weak ETag / 304 Not Modified caching to /api/stats/me for faster repeat Home page loads',
      'Skip admin organization-status evaluation on initial Home load and defer non-critical Home fetches until startup data resolves',
    ],
  },
  {
    version: '1.5.1',
    date: '2026-12-06',
    title: 'Faster Series Detail Page Loading',
    changes: [
      'Scoped organizer series-stats queries to only the target series instead of scanning the entire library, speeding up Series, Book, Author, and Narrator detail pages',
      'Added debounced hover/focus prefetching and lazy chunk warming on Series cards for near-instant Series Detail navigation',
    ],
  },
  {
    version: '1.5.0',
    date: '2026-12-06',
    title: 'Faster Search Results & Unified Server Search',
    changes: [
      'Added a dedicated /api/search endpoint with FTS5 + BM25 ranking, RBAC scoping, and ETag caching so All-libraries search no longer downloads the entire multi-library catalog.',
      'Optimized /api/books FTS search to scope libraryId in SQLite, load progress only for returned books, omit descriptions, and skip unnecessary admin organization-status checks.',
      'Capped sections on the Search All tab with View all links, added incremental Show more chunked rendering on category tabs, and lazy-loaded author avatars.',
      'Eliminated duplicate background searches in GlobalSearchBar, cached unmonitored missing books across mounts, and filtered missing releases before building card items.',
    ],
  },
  {
    version: '1.4.4',
    date: '2026-12-06',
    title: 'Hardcover Author Initial Matching',
    changes: [
      'Auto-correct spaced author initials (e.g. "B. V. Larson" to "B.V. Larson") in Hardcover auto-matching and manual search',
      'Add surname and title-only fallback queries with strict Title + Author verification for Hardcover auto-matching',
    ],
  },
  {
    version: '1.4.3',
    date: '2026-12-06',
    title: 'Fix Hardcover search modal layout',
    changes: [
      'Fixed the misaligned search icon, clear button, and Search button in the Match on Hardcover modal, and improved mobile search result card layout.',
    ],
  },
  {
    version: '1.4.2',
    date: '2026-12-06',
    title: 'Hardcover Change Detection',
    changes: [
      'Skip already up-to-date books with zero API calls during Hardcover auto-sync and Sync All',
      'Added optional Force re-sync checkbox in Settings → Hardcover',
    ],
  },
  {
    version: '1.4.1',
    date: '2026-12-06',
    title: 'Faster Book Detail Page Load',
    changes: [
      'Prefetch book detail data and route chunk on card hover/press and pass summary preview state across pages',
      'Code-split heavy admin panels, modals, and collapsed accordions out of the initial BookDetailPage bundle',
      'Skip synchronous filesystem stat checks on GET /api/books/:id when tracks exist in SQLite and defer collapsed track tree calculation',
    ],
  },
  {
    version: '1.4.0',
    date: '2026-12-06',
    title: 'Hardcover Progress Sync',
    changes: [
      'Added per-user Hardcover integration (Settings → Hardcover) with encrypted API token storage and connection testing',
      'Added automatic throttled progress & finish syncing to Hardcover (matching by ASIN/ISBN or strict Title + Author)',
      'Added manual Sync All via live toast progress and per-book Hardcover match/sync controls on Book Detail',
    ],
  },
  {
    version: '1.3.2',
    date: '2026-12-06',
    title: 'Faster Book Detail Cover Loading',
    changes: [
      'Load the cached 500x500 WebP cover thumbnail with eager high-priority decoding on the book detail page instead of fetching the uncached full-resolution image, while keeping full-resolution viewing in the cover lightbox',
    ],
  },
  {
    version: '1.3.1',
    date: '2026-12-06',
    title: 'Clean up search results header controls',
    changes: [
      'Keep Search title, result count, and single-line All libraries toggle aligned on the top toolbar row; move category filter pills into a single-row horizontally scrollable strip on mobile and hide empty 0-count tabs',
    ],
  },
  {
    version: '1.3.0',
    date: '2026-12-06',
    title: 'Cross-Library Search',
    changes: [
      "Added an optional 'Search all libraries' checkbox to the search bar dropdown and Search Results page when your account has multiple libraries.",
      "Your 'Search all libraries' preference is now saved to your account and synced across devices and sessions, with library labels on results and direct navigation to each entity's library.",
    ],
  },
  {
    version: '1.2.3',
    date: '2026-12-06',
    title: 'FTS5 + BM25 Search in Web UI',
    changes: [
      'Wired global search bar and search results page to SQLite FTS5 + BM25 ranking (including description search) with instant offline fallback',
      'Defaulted GET /api/books?search=... to BM25 relevance ranking when no explicit sort is specified',
    ],
  },
  {
    version: '1.2.2',
    date: '2026-12-06',
    title: 'Live backup compression progress',
    changes: [
      'Stream database backup archive compression with real-time percentage, processed/total bytes, throughput speed, and live compressed archive size in the backup toast.',
      'Report live byte progress and transfer speed during cover-art staging.',
    ],
  },
  {
    version: '1.2.1',
    date: '2026-12-06',
    title: 'Fast Saved Backups listing',
    changes: [
      'Cache backup archive metadata in persistent sidecar files and pack manifest.json first so Saved Backups loads near-instantly without decompressing large archives.',
      'Keep the Saved Backups list visible while refreshing.',
    ],
  },
  {
    version: '1.2.0',
    date: '2026-12-06',
    title: 'Admin backup storage breakdown',
    changes: [
      "Added a live 'What's Included in a Backup' card on Admin → Backups showing SQLite database categories (with expandable per-table sizes), cached cover art, and excluded items.",
      'Added per-archive size breakdowns (database, covers, manifest, and gzip compression savings) to each saved backup.',
    ],
  },
  {
    version: '1.1.1',
    date: '2026-12-06',
    title: 'Database Backup Progress Toast',
    changes: [
      'Database backups (manual and scheduled) now run as cancellable background jobs with live stage and progress updates in the shared notification toast stack.',
      'Saved Backups list automatically refreshes when a backup finishes.',
    ],
  },
  {
    version: '1.1.0',
    date: '2026-12-06',
    title: 'Automated Backups & Restore',
    changes: [
      'Added atomic SQLite + cover art backups with scheduled daily retention pruning',
      'Added Admin Backups tab with manual backup, download, delete, and upload-restore (Dev → Prod migration) with automatic pre-restore safety snapshots',
    ],
  },
  {
    version: '1.0.3',
    date: '2026-12-06',
    title: 'Android Sleep Timer Sync Fix',
    changes: [
      "Prevented WebView preference sync from overwriting the Android player's device-local sleep timer.",
    ],
  },
  {
    version: '1.0.2',
    date: '2026-12-06',
    title: 'Remove legacy compatibility shims',
    changes: [
      'Migrated and dropped legacy single customTheme preference and text shake-to-reset intensity column in favor of customThemes and integer intensity.',
      'Removed legacy non-scoped URL redirects, localStorage daily goal migration, and historical book-history/embed temp backfills.',
    ],
  },
  {
    version: '1.0.1',
    date: '2026-12-05',
    title: 'Always write sidecar covers',
    changes: [
      'Always write cover images as sidecar files in book folders across scans, uploads, URL imports, matches, file metadata imports, inbox imports, and organize moves.',
      'Automatically backfill missing sidecar covers from cached covers on the next library scan.',
    ],
  },
  {
    version: '1.0.0',
    date: '2026-12-05',
    title: 'Initial Release',
    changes: ['Initial 1.0.0 release of the audiobook-server web app.'],
  },
];

export { WEB_APP_VERSION } from '../lib/app-version.ts';
