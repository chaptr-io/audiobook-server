export { compareAppVersions } from '../lib/app-version.ts';

export interface AndroidChangelogEntry {
  version: string;
  date: string;
  title: string;
  changes: string[];
}

export const ANDROID_CHANGELOG: AndroidChangelogEntry[] = [
  {
    version: '1.23.10',
    date: '2027-01-02',
    title: 'Security & IPC Hardening',
    changes: [
      'Enforced WebView shell CSP replay and stricter MediaSession/widget IPC boundaries',
      'Added explicit logout offline storage and shared-cover cleanup with path-encoded API requests',
      'Validated Android Auto browse IDs to block traversal and query injection',
    ],
  },
  {
    version: '1.23.9',
    date: '2027-01-02',
    title: 'Audit and polish all 17 Android locales',
    changes: [
      'Localized Android Auto book count plurals, unknown author fallback, and rewind/forward media action labels across all 17 languages (using values-iw for Hebrew).',
      'Polished phrasing, XML escaping, and compact Android Auto tab labels to avoid truncation.',
    ],
  },
  {
    version: '1.23.8',
    date: '2027-01-02',
    title: 'Keep Hebrew translations in built APKs',
    changes: [
      'Added the iw locale qualifier alongside he in localeFilters so Hebrew string resources are retained in debug and release APKs',
    ],
  },
  {
    version: '1.23.7',
    date: '2027-01-01',
    title: 'Fix Hebrew localization resource folder',
    changes: [
      'Renamed Android Hebrew string resources from values-he to values-iw so Android resolves Hebrew translations properly',
    ],
  },
  {
    version: '1.23.6',
    date: '2027-01-01',
    title: 'Modularize AudiobookMediaService & OfflineLibraryScreen; fix Auto translations',
    changes: [
      'Split AudiobookMediaService into book loader, network recovery, and state bus; unify NetworkMonitor across Activity and service',
      'Split OfflineLibraryScreen into OfflineCoverCache and OfflineBookList; remove dead syncDefaultAudioSnapshot and legacy test-only wrappers',
      'Add missing auto_tab_browse_subtitle translations across all 16 locales (clearing lintDebug errors)',
    ],
  },
  {
    version: '1.23.5',
    date: '2027-01-01',
    title: 'Modularize MainActivity, ApiClient, and JS bridge; prune dead resources',
    changes: [
      'Split ApiClient into auth, download, and web-proxy collaborators with unified streaming downloads',
      'Decompose MainActivity and AudiobookJsBridge into cohesive extensions and delegates while preserving all bridge signatures',
      'Consolidate PlayerFormatters and cover bitmap decoding; remove unused drawables, action_set strings, and dead symbols',
    ],
  },
  {
    version: '1.23.4',
    date: '2027-01-01',
    title: 'Offline library search & voice intent support',
    changes: [
      'Add multi-token filter bar to Offline Downloads and forward offline voice search queries directly into it',
      'Persist library names on downloaded books so offline Android Auto library folders show real names',
    ],
  },
  {
    version: '1.23.3',
    date: '2027-01-01',
    title: 'Android Auto & offline search fixes',
    changes: [
      'Upgrade offline Android Auto search to ranked multi-token Unicode matching with cache invalidation and auth-expiry error handling',
      'Reduce Android Auto series payload with compact=true and display real library names for offline library folders',
    ],
  },
  {
    version: '1.23.2',
    date: '2027-01-01',
    title: 'Keep Offline Mini-Player Visible for Buffered Streams',
    changes: [
      'Kept the offline library mini-player visible when a non-downloaded buffered book is active in ExoPlayer',
    ],
  },
  {
    version: '1.23.1',
    date: '2027-01-01',
    title: 'Android Auto Offline & Offline Library Fixes',
    changes: [
      'Added offline browse fallbacks, audio-only pagination filtering, and localized tab titles in Android Auto',
      'Fixed offline cover cache invalidation and combo-book offline EPUB reading progress',
    ],
  },
  {
    version: '1.23.0',
    date: '2027-01-01',
    title: 'Multiple Ebooks per Book',
    changes: [
      'Download, cache, and serve multiple ebook files and alignments per book offline',
      'Track and sync offline reading progress independently per ebook file',
      'Added an offline ebook picker when opening downloaded books with multiple ebooks',
    ],
  },
  {
    version: '1.22.3',
    date: '2027-01-01',
    title: 'Offline Library Cover & Ebook Progress Fixes',
    changes: [
      'Eliminated stale cover flash when switching offline books and surfaced 0-byte queued/paused downloads',
      'Added offline ebook-only reading progress display on OfflineLibraryScreen',
    ],
  },
  {
    version: '1.22.2',
    date: '2027-01-01',
    title: 'Offline Library & Player Accessibility Polish',
    changes: [
      'Fixed offline player sheet state sync, removed book detail flash on expand, isolated cover caching per server, and surfaced incomplete/failed downloads for cleanup',
      'Showed explicit per-book audio override badges even when matching defaults and suppressed TalkBack traversal behind player overlays',
    ],
  },
  {
    version: '1.22.1',
    date: '2026-12-31',
    title: 'Player Dialogs, Offline Parity & Slider Performance',
    changes: [
      'Fixed Bookmarks dialog inline-edit row click, added Cancel-Edit, dirty-gated Save, 250-char limit, busy dismiss/Back guards, IME scrolling, and replaced the History clear AlertDialog with an in-window confirm dialog.',
      'Added nav-bar clearance to the Controls Locked overlay, moved slider persistence/IPC writes off the drag hot path and disk sync off the main thread, and aligned chapter-skip buttons, offline download removal, failed-download recovery, and File Info fallbacks.',
      'Added the Custom Vocal EQ chip and light-theme track contrast in settings, hydrated custom sleep timers with shake sensitivity readouts, fixed fade-out draft commit-on-blur, and updated live scrub-preview book progress.',
    ],
  },
  {
    version: '1.22.0',
    date: '2026-12-31',
    title: 'Multi-Format Ebook Offline Support',
    changes: [
      'Preserved native ebook file extensions (PDF, AZW3, MOBI, FB2, FB2.ZIP, CBZ, EPUB) and MIME types for offline downloads and WebView playback',
    ],
  },
  {
    version: '1.21.3',
    date: '2026-12-30',
    title: 'Offline Ebook Reader & Sync Hardening',
    changes: [
      'Preserved local offline EPUB reader sessions on reconnect, expanded WebView asset cache cap, and guarded local reading progress merges against stale metadata.',
    ],
  },
  {
    version: '1.21.2',
    date: '2026-12-30',
    title: 'Add Read Action for Hybrid Books in Offline Library',
    changes: [
      'Show Read button alongside Play for downloaded hybrid books in OfflineLibraryScreen',
    ],
  },
  {
    version: '1.21.1',
    date: '2026-12-30',
    title: 'Fix Offline Ebook Cold-Open & Redownload',
    changes: [
      'Preserve BookEbookDto.downloadUrl for cold-offline reader loading and commit staged update_book.epub on redownload',
      'Fix offline reader navigation lifecycle in MainActivity and pass hasAudio in offline Next-in-Series resolver',
    ],
  },
  {
    version: '1.21.0',
    date: '2026-12-30',
    title: 'Offline Ebook Downloads & Reader',
    changes: [
      'Download EPUBs and alignments for ebook-only and hybrid books in DownloadStore/BookDownloadManager with cold-offline WebView serving and queued reading progress sync',
      'Add Read action in Offline Library for downloaded ebooks and filter ebook-only entries from Android Auto and Next-in-Series playback',
    ],
  },
  {
    version: '1.20.3',
    date: '2026-12-29',
    title: 'Allow EPUB Reader Subframes in WebView',
    changes: [
      'Allow same-origin blob: subframe navigations in the in-app WebView so the companion EPUB reader renders chapter content cleanly',
    ],
  },
  {
    version: '1.20.2',
    date: '2026-12-29',
    title: 'Allow Save on Cancel-less Forms',
    changes: [
      'Kept Save and Apply buttons enabled in native bookmark rename and custom player duration controls (which have no Cancel button).',
    ],
  },
  {
    version: '1.20.1',
    date: '2026-12-29',
    title: 'Disable Unchanged Save Buttons',
    changes: [
      'Disabled Save and Apply buttons in native bookmark rename, server rename, and custom player duration controls until changes are made.',
    ],
  },
  {
    version: '1.20.0',
    date: '2026-12-28',
    title: '17-Language Localization Pack (Tiers 1–3)',
    changes: [
      'Added Android strings.xml translations, localeFilters, and Android 13+ per-app locale config for 17 languages including RTL support for Arabic and Hebrew.',
    ],
  },
  {
    version: '1.19.3',
    date: '2026-12-28',
    title: 'Offline Library & Player Localization',
    changes: [
      'Localized OfflineLibraryScreen delete dialogs and OfflineNowPlayingSheet error dismissal for English and Spanish.',
    ],
  },
  {
    version: '1.19.2',
    date: '2026-12-28',
    title: 'Download Notification Localization',
    changes: [
      'Localized offline download notification channel name and description for English and Spanish.',
    ],
  },
  {
    version: '1.19.1',
    date: '2026-12-28',
    title: 'Android Auto Localization',
    changes: [
      'Localized Android Auto browse tree tabs and fallback labels for English and Spanish.',
    ],
  },
  {
    version: '1.19.0',
    date: '2026-12-28',
    title: 'Multi-Locale Support (English & Spanish)',
    changes: [
      'Added Spanish (es) localization resources and Android 13+ per-app language config.',
      'Added WebView setUiLocale bridge sync for native player dialogs and resources.',
    ],
  },
  {
    version: '1.18.0',
    date: '2026-12-28',
    title: 'Seek Bar Skip Pill',
    changes: [
      'Added a YouTube-style skip delta pill (+15, -15, +45, -5m) directly on the native player seek bar thumb when rewinding or fast-forwarding, with net accumulation across rapid skips.',
    ],
  },
  {
    version: '1.17.0',
    date: '2026-12-27',
    title: 'Dramatized edition autoplay support',
    changes: [
      'Added dramatized edition tracking to book/download models and updated offline next-in-series autoplay to prefer matching standard or dramatized editions.',
    ],
  },
  {
    version: '1.16.22',
    date: '2026-12-26',
    title: 'Hide WebView Scrollbars',
    changes: [
      'Disabled native Android WebView vertical and horizontal scrollbars so scrolling no longer shows a gray bar overlapping the floating header',
    ],
  },
  {
    version: '1.16.21',
    date: '2026-12-26',
    title: 'Write-Through Web Asset Cache',
    changes: [
      'Added write-through caching for /assets/* misses in WebView so new JS/CSS bundles after a server update are downloaded once instead of twice',
    ],
  },
  {
    version: '1.16.20',
    date: '2026-12-26',
    title: 'WebView lifecycle, retry overlay, downloads, and theme fixes',
    changes: [
      'Fixed background WebView renderer death leaving a blank screen on resume',
      'Fixed Connection Error Retry keeping error recovery visible when the server is still unreachable',
      'Fixed authenticated non-APK WebView downloads on Android 8-9, circadian custom theme transitions, and voice search intent routing',
    ],
  },
  {
    version: '1.16.19',
    date: '2026-12-26',
    title: 'SSO login, playback, offline sync & Android Lint fixes',
    changes: [
      'Fix Android SSO login callback with singleTask launch mode and persisted PKCE verifier',
      'Fix multi-track Next/Prev End-of-Chapter sleep timer, explicit start-position remote-sync clobbering, Android Auto duplicate sync, and WebView offline bookmark queueing',
      'Fix OfflineSyncStore worker scheduling, Player Settings IME keyboard padding, Android Auto voice search manifest filter, and all 45 Gradle Lint errors',
    ],
  },
  {
    version: '1.16.18',
    date: '2026-12-26',
    title: 'Offline cover cache & palette key fixes',
    changes: [
      'Revalidated offline cover bitmaps against file mtime on cache hits and cleared cache entries when covers are removed',
      'Scoped OfflineNowPlayingSheet Chameleon palette keys by server ID and reset glow to Neutral while loading a new cover',
    ],
  },
  {
    version: '1.16.17',
    date: '2026-12-26',
    title: 'Chameleon tinting, widget rewind, cover cache & SSO fixes',
    changes: [
      'Fixed Chameleon tinting turning controls transparent on coverless or loading books and removed double-tinting in the expanded player sheet',
      'Preserved active alternate audio version when rewinding from the home-screen widget while idle',
      'Invalidated in-memory offline cover bitmaps and Chameleon palettes on cover updates, server/user switches, and logout',
      'Removed redundant async storage wipe during cross-user SSO sign-in and synchronized shell cache revalidation job cancellation',
    ],
  },
  {
    version: '1.16.16',
    date: '2026-12-26',
    title: 'Offline, Multi-Server & Theme Fixes',
    changes: [
      'Fix cross-user offline wipe ordering, multi-server switch serialization, and stale 401 refresh guards',
      'Preserve active version, loudness, and pending bookmarks across offline playback and metadata refreshes',
      'Fix live Chameleon artwork tinting and stale shell revalidation race conditions',
    ],
  },
  {
    version: '1.16.15',
    date: '2026-12-26',
    title: 'Playback, Theme & Multi-Server Reliability',
    changes: [
      'Fixed alternate audio version playback on downloaded books so requesting a non-downloaded version streams that version instead of playing the local download',
      'Cancelled and server-scoped reconnect probes and shell-cache revalidations across server switches to prevent stale URL overwrites or WebView hijacks',
      'Preserved Web-synced custom and Chameleon palettes on native Android chrome when Circadian auto-switch is enabled',
    ],
  },
  {
    version: '1.16.14',
    date: '2026-12-25',
    title: 'HTTPS Redirect Safety & Authenticated APK Updates',
    changes: [
      'Blocked cross-scheme HTTPS-to-HTTP credential downgrades and added persistent same-host HTTP-to-HTTPS upgrade handling across health checks and WebView reconnects',
      'Switched in-app APK updates to OkHttp with Bearer auth, automatic 401 token refresh, private/user CA trust, and persisted pending-install recovery',
      'Distinguished proxy/CSRF 403 responses from explicit account_disabled revocations so offline tokens and downloads stay intact on transient proxy errors',
    ],
  },
  {
    version: '1.16.13',
    date: '2026-12-25',
    title: 'Offline sync, download resume & cookie cleanup fixes',
    changes: [
      'Fixed WebView logout and server-switch cookie cleanup to clear the real ab_saved_accounts cookie on /api/auth.',
      'Added stale-track retry fallback and delete-resurrection guards for offline bookmark sync, plus ETag If-Range validation on resumable track downloads.',
      'Prevented null codeVerifier serialization on legacy Android SSO exchanges.',
    ],
  },
  {
    version: '1.16.12',
    date: '2026-12-25',
    title: 'Sync Integrity, Multi-Account Isolation & Cover Concurrency Fixes',
    changes: [
      'Stopped Android progress sync from clearing server-side per-book audio overrides (speed, boost, leveling, DRC, EQ)',
      'Hardened in-flight token refresh/SSO against mid-flight server switches and logouts, added cross-user offline cache isolation on account switch/logout, and fixed scoped cover cache cleanup on server removal',
      'Removed global network lock contention in CoverContentProvider for Android Auto, throttled sleep-timer ShakeDetector WakeLock updates, fixed MediaSession internal-controller UID checks, and awaited download cancellation before deletion',
    ],
  },
  {
    version: '1.16.11',
    date: '2026-12-25',
    title: 'Android Auto, Software EQ & Parity Hardening',
    changes: [
      'Replaced hardware AudioTrack Equalizer with a deterministic pre-limiter 5-band biquad EQ inside SpeechAudioProcessor (with 24/32-bit PCM support, lookahead limiter fix, and Vocal Clarity parity)',
      'Hardened Android Auto (4-tab Browse layout, onGetItem, cover URI grants, inProgress Continue Listening, pagination, voice queries, MediaButtonReceiver), playback resumption, and home-screen widget FGS/ANR & logout cleanup',
      'Fixed online media-notification expand, offline last-bookmark deletion, per-book override scoping/resets, EoC sleep timer, shake WakeLock, HTTP-to-HTTPS & multi-account isolation, minimal-border slider visibility, Controls Lock Back blocking, and TalkBack semantics',
    ],
  },
  {
    version: '1.16.10',
    date: '2026-12-25',
    title: 'Download & Sync Reliability Fixes',
    changes: [
      'Hardened BookDownloadManager cancel/resume locking and partial range verification, fixed 403-after-refresh handling, and guarded remote-sync IO writes against server switches',
    ],
  },
  {
    version: '1.16.9',
    date: '2026-12-25',
    title: 'Offline Bookmark Sync Hardening',
    changes: [
      'Prevented duplicate offline bookmark creates and in-flight create/delete races during sync flushes',
    ],
  },
  {
    version: '1.16.8',
    date: '2026-12-24',
    title: 'SSO PKCE & Redirect Cookie Security',
    changes: [
      'Bound Android SSO deep-link callbacks with PKCE S256 verification and rejected unsolicited callback intents',
      'Prevented background HTML, asset, and cover fetches from leaking session cookies across origins or redirects',
    ],
  },
  {
    version: '1.16.7',
    date: '2026-12-24',
    title: 'Offline Controls & Sync Reliability Fixes',
    changes: [
      'Fixed offline player controls being blocked after an offline cold start',
      'Prevented slow background sync or metadata refresh from overwriting manual skips or newer local progress',
      'Scoped image fetch Authorization headers strictly to the configured server origin',
    ],
  },
  {
    version: '1.16.6',
    date: '2026-12-23',
    title: 'Clean up unused media service imports',
    changes: [
      'Remove unused Kotlin imports in AudiobookMediaService and AudiobookMediaServicePersistence',
    ],
  },
  {
    version: '1.16.5',
    date: '2026-12-23',
    title: 'Playback, Multi-Server, and Offline Sync Fixes',
    changes: [
      'Fixed cross-server progress flush isolation, background resume sync race, overlapping book load race, and Android Auto double media-item setup',
      'Prevented infinite OfflineSyncWorker retries on expired auth or orphaned queues and enforced trusted-origin checks across the WebView bridge',
      'Consolidated atomic file writes with unique temp files, scoped playback history per server with LRU bounds, and cleaned up stale redownload temp files',
    ],
  },
  {
    version: '1.16.4',
    date: '2026-12-22',
    title: 'Android Security Hardening',
    changes: [
      'Restrict external media controllers to playback transport commands only',
      'Verify downloaded APK package name and signing certificate before launching updates',
    ],
  },
  {
    version: '1.16.3',
    date: '2026-12-21',
    title: 'Shorter App Icon Label',
    changes: ['Changed the Android launcher app name to Audiobooks.'],
  },
  {
    version: '1.16.2',
    date: '2026-12-21',
    title: 'Dependency updates',
    changes: ['Updated Media3 to 1.11.2 and Activity Compose to 1.13.1'],
  },
  {
    version: '1.16.1',
    date: '2026-12-20',
    title: 'Download Format Metadata',
    changes: [
      'Include local track codec, filename, and MIME type in Android download digests so the Update Downloaded Copy modal displays the downloaded format.',
    ],
  },
  {
    version: '1.16.0',
    date: '2026-12-20',
    title: 'Auto-Play Next Book in Series',
    changes: [
      'Automatically load and play the next consecutive book in the same series when playback finishes, including background/Android Auto and offline downloads (never skipping a missing number).',
      'Added Series Auto-Play and optional decimal/novella toggles to Android Player Settings.',
    ],
  },
  {
    version: '1.15.26',
    date: '2026-12-19',
    title: 'Rebrand to Advanced Audiobooks',
    changes: [
      'Updated Android app launcher name to Adv Audiobooks and Now Playing widget, server setup screen, and Android Auto browse title to Advanced Audiobooks.',
    ],
  },
  {
    version: '1.15.25',
    date: '2026-12-19',
    title: 'Wave 5 Android modularization',
    changes: [
      'Extract shared CoverBitmapDecoder with unit tests',
      'Deduplicate WebView main-frame error handling and move playback activity DTOs to ApiModels',
    ],
  },
  {
    version: '1.15.24',
    date: '2026-12-19',
    title: 'Wave 3 atomic file writes and cross-stack deduplication',
    changes: [
      'Add shared FileAtomics helper and use atomic writes for downloaded book covers',
      'Prevent CancellationException swallowing during download cover fetch',
    ],
  },
  {
    version: '1.15.23',
    date: '2026-12-19',
    title: 'Wave 1 audit fixes and Kotlin cleanup',
    changes: [
      'Fix shake-to-reset sleep timer window clamping during server preference sync',
      'Prevent CancellationException from queueing duplicate offline bookmark operations',
      'Fix mini-player clock locale formatting and remove 928 unused Kotlin imports',
    ],
  },
  {
    version: '1.15.22',
    date: '2026-12-19',
    title: 'Prune orphaned offline bookmark update ops',
    changes: [
      'Drop orphaned local-bm-* bookmark update operations when their parent create was permanently dropped so OfflineSyncWorker does not retry endlessly.',
    ],
  },
  {
    version: '1.15.21',
    date: '2026-12-19',
    title: 'Resolve remote seek across tracks when trackId is null',
    changes: [
      'Map overall book position across tracks in AudiobookMediaServiceRemoteSync when remote progress omits trackId.',
    ],
  },
  {
    version: '1.15.20',
    date: '2026-12-19',
    title: 'Accept ISO-8601 timezone offsets in progress sync',
    changes: [
      'Parse numeric timezone offsets in ProgressSyncManager.parseIsoEpochMs and support optional creditDuration on progress sync requests.',
    ],
  },
  {
    version: '1.15.19',
    date: '2026-12-19',
    title: 'Guard background resume sync and offline progress reconciliation',
    changes: [
      'Prevent pause or audio-focus loss during background resume sync from overwriting newer server progress, and clear stale overallPositionSec/finishedAt when local pending progress wins.',
    ],
  },
  {
    version: '1.15.18',
    date: '2026-12-19',
    title: 'Preserve multi-track progress across book conversions',
    changes: [
      'Include overall book position in progress sync requests and stale-track fallback retries so multi-track offline progress remaps cleanly after server-side conversions.',
    ],
  },
  {
    version: '1.15.17',
    date: '2026-12-19',
    title: 'Preserve active track timeline on metadata refresh',
    changes: [
      'Keep active book tracks and chapters intact during mid-playback metadata refreshes and seamlessly remap progress when switching to an updated download',
    ],
  },
  {
    version: '1.15.16',
    date: '2026-12-19',
    title: 'Fix downloaded book resume sync',
    changes: [
      'Sync newer server progress (including across converted versions) when resuming a downloaded book and prevent premature stale progress flushes',
    ],
  },
  {
    version: '1.15.15',
    date: '2026-12-19',
    title: 'Phase 4 Performance Polish',
    changes: [
      'Skip redundant onStart() download snapshot refresh when offline sync queue is empty',
      'Parallelize background shell asset prefetch (Semaphore 4) and skip black scrim overdraw when player sheet is fully expanded',
    ],
  },
  {
    version: '1.15.14',
    date: '2026-12-19',
    title: 'Fix Baseline Profile Rule Syntax',
    changes: ['Fix ART baseline-prof.txt wildcard method syntax (->**(**)**) for release builds'],
  },
  {
    version: '1.15.13',
    date: '2026-12-19',
    title: 'Phase 3 Performance Polish',
    changes: [
      'Downsampled active cover decoding, OfflineCoverCache memory trimming, widget bitmap recycling, and 25fps AmbientPlayerBackdrop delay',
      'Cached BookAudioOverrideStore, hoisted CoverContentProvider regexes, WebView startup executor leak fix, English locale filtering, and expanded baseline profile',
    ],
  },
  {
    version: '1.15.12',
    date: '2026-12-19',
    title: 'Remove white border line above mini-player progress bar',
    changes: [
      'Removed the 1dp glass top divider above the mini-player progress bar so the progress bar sits flush at the top edge',
    ],
  },
  {
    version: '1.15.11',
    date: '2026-12-19',
    title: 'Fix stacked glass seam between Android mini-player and bottom nav',
    changes: [
      'Restored vertical top sheen on docked mini-player and bottom navigation bar so stacked glass surfaces blend seamlessly',
    ],
  },
  {
    version: '1.15.10',
    date: '2026-12-19',
    title: 'Polish Liquid Glass native bottom chrome',
    changes: [
      'Boosted light-mode glass opacity and softened borders with diagonal specular sheen on the native mini-player and bottom navigation bar',
    ],
  },
  {
    version: '1.15.9',
    date: '2026-12-19',
    title: 'Cold-start, WebView & download bridge optimizations',
    changes: [
      'Added incremental download progress JS bridge updates and scoped player overlay download state',
      'Moved offline library, server setup, and scrubber pref I/O off the main thread and made WebCoverCache lock-free with a dedicated bounded cover client',
    ],
  },
  {
    version: '1.15.8',
    date: '2026-12-19',
    title: 'Player rendering, battery & memory optimizations',
    changes: [
      'Eliminated per-frame Compose recompositions during player transitions and wavy scrubber playback',
      'Stopped idle 500ms background ticker, used local wake mode for offline playback, and halved resume snapshot memory',
    ],
  },
  {
    version: '1.15.7',
    date: '2026-12-19',
    title: 'Subtle Default Borders & Shadows',
    changes: [
      'Default native theme fallback to subtle borders and subtle shadows to match Web and Server.',
    ],
  },
  {
    version: '1.15.6',
    date: '2026-12-18',
    title: 'Cross-version progress mapping',
    changes: [
      'Map playback progress across track layouts when a local offline download uses an older version than the server (e.g. multi-track MP3 vs converted single-file M4B)',
    ],
  },
  {
    version: '1.15.5',
    date: '2026-12-18',
    title: 'Clean skip button styling',
    changes: ['Removed resting background and border from rewind and fast-forward player buttons'],
  },
  {
    version: '1.15.4',
    date: '2026-12-18',
    title: 'Material 3 Expressive player controls',
    changes: [
      'Added Material 3 Expressive wavy active scrubber and vertical-bar handle to the native player',
      'Added spring-morphed Play/Pause squircle, tonal pill skip buttons, and morphing utility and mini-player controls',
    ],
  },
  {
    version: '1.15.3',
    date: '2026-12-18',
    title: 'Remove Selectable App Icons',
    changes: [
      'Removed the custom launcher icon switcher and restored the default launcher icon directly on MainActivity.',
    ],
  },
  {
    version: '1.15.2',
    date: '2026-12-18',
    title: 'Rebrand to Powerful Audiobooks',
    changes: [
      'Updated Android app name, Now Playing widget, server setup screen, and Android Auto browse title to Powerful Audiobooks.',
    ],
  },
  {
    version: '1.15.1',
    date: '2026-12-18',
    title: 'Navigation menu background options',
    changes: [
      'Added Hidden option to Navigation menu Background setting alongside Translucent and Solid for the native bottom navigation bar',
    ],
  },
  {
    version: '1.15.0',
    date: '2026-12-18',
    title: '15 New Tan, Sepia & Apple Finish Themes',
    changes: [
      'Added 1:1 native Android support for 9 light tan/brown/sepia themes and 6 Apple hardware/retro finish themes.',
    ],
  },
  {
    version: '1.14.0',
    date: '2026-12-18',
    title: '24 New Visual Themes',
    changes: [
      'Added 1:1 native Android support for 24 new visual themes across Editorial, Hardware, Bedtime, Atmospheric, Retro, Developer, Gray, and Light Brown palettes.',
    ],
  },
  {
    version: '1.13.29',
    date: '2026-12-18',
    title: 'History Clear Confirmation',
    changes: ['Require confirmation before clearing Playback Position History'],
  },
  {
    version: '1.13.28',
    date: '2026-12-18',
    title: 'Simplify Per-Book Audio Overrides',
    changes: [
      "Removed 'Set default' / 'Set as default' buttons from per-book override sections in the Speed and Sound dialogs (manage account-wide defaults in Settings)",
    ],
  },
  {
    version: '1.13.27',
    date: '2026-12-18',
    title: 'Android Performance & Battery Optimizations',
    changes: [
      'Added in-memory caching for downloaded book metadata and auth tokens to eliminate redundant disk JSON reads and Keystore IPCs',
      'Reduced battery drain and Compose recomposition by gating hidden player sheet composition, caching chapter timelines and ambient backdrop shaders, and throttling background WorkManager sync jobs',
      'Moved saved-server data deletion off the main thread, eliminated 48 PackageManager IPCs on every app backgrounding, and batched player preference writes',
    ],
  },
  {
    version: '1.13.26',
    date: '2026-12-17',
    title: 'Classic chrome backdrop options',
    changes: [
      'Simplified per-section chrome style to Glass or Classic with Translucent, Solid, and Hidden header background options',
    ],
  },
  {
    version: '1.13.25',
    date: '2026-12-17',
    title: 'Independent per-section chrome styles',
    changes: [
      'Unified chrome style into independent Glass, Classic, and Solid pickers per section',
    ],
  },
  {
    version: '1.13.24',
    date: '2026-12-17',
    title: 'Per-section Liquid Glass toggles',
    changes: [
      'Added per-section Liquid Glass disable toggles to fall back to solid opaque chrome for player and bottom navigation',
    ],
  },
  {
    version: '1.13.23',
    date: '2026-12-17',
    title: 'Classic chrome transparency controls',
    changes: [
      'Added independent transparency toggles for classic player bar and bottom navigation bar',
    ],
  },
  {
    version: '1.13.22',
    date: '2026-12-17',
    title: 'Restore Vibrant Play Buttons',
    changes: [
      'Restored vibrant prominent accent styling for native mini-player and full-screen Play/Pause buttons.',
    ],
  },
  {
    version: '1.13.21',
    date: '2026-12-17',
    title: 'Refine Soft Liquid Glass Play Buttons',
    changes: [
      'Removed muddy dark outlines and switched Play/Pause glass buttons to crisp neutral dark/light ink, richer translucent tint, and a brighter inner specular bevel.',
    ],
  },
  {
    version: '1.13.20',
    date: '2026-12-17',
    title: 'Soft Tinted Liquid Glass Play Buttons',
    changes: [
      'Updated native mini-player and full-screen Play/Pause buttons to use Apple-style soft translucent tinted Liquid Glass with adaptive tinted ink and optical rim highlights.',
    ],
  },
  {
    version: '1.13.19',
    date: '2026-12-17',
    title: 'Dependency Updates',
    changes: ['Updated Android Gradle Plugin, Kotlin 2.5, Compose BOM, and AndroidX dependencies'],
  },
  {
    version: '1.13.18',
    date: '2026-12-16',
    title: 'Bottom Nav Tap Feedback',
    changes: [
      'Replace the rectangular ripple box on native bottom navigation tabs with a subtle press scale-down animation matching mobile web',
    ],
  },
  {
    version: '1.13.17',
    date: '2026-12-16',
    title: 'Fix Keyboard Resume Visual Glitch',
    changes: [
      'Skip resume snapshot capture while the soft keyboard is open and prevent snapshot stretching on height changes',
      'Avoid flashing the bottom-chrome glass blur strip above the keyboard when returning to the app',
    ],
  },
  {
    version: '1.13.16',
    date: '2026-12-16',
    title: 'Fix WebView Keyboard Page Shift',
    changes: [
      'Prevent IME focus scroll helper from scrolling the page body when the focused input is already visible or inside a fixed/sticky header, toolbar, or popover',
    ],
  },
  {
    version: '1.13.15',
    date: '2026-12-16',
    title: 'Smooth Player Modal Transitions',
    changes: [
      'Fixed the background darkening blink at the end of Android player modal transitions by rendering player dialogs with an in-window Compose modal backdrop',
    ],
  },
  {
    version: '1.13.14',
    date: '2026-12-16',
    title: 'Smooth cover corners on player minimize',
    changes: [
      'Keep cover art corners and border smoothly rounded at the exact mini-player radius during player minimize and expand transitions.',
    ],
  },
  {
    version: '1.13.13',
    date: '2026-12-16',
    title: 'Liquid Glass Bottom Nav & Mini-Player',
    changes: [
      'Matched Android native mini-player and bottom navigation bar to the Liquid Glass and Classic chrome styles with seamless stacked surfaces, synced glass settings, and matching WebView backdrop refraction',
    ],
  },
  {
    version: '1.13.12',
    date: '2026-12-16',
    title: 'Fix translucent mini player crossfade flash',
    changes: [
      'Compensate sheet background alpha during minimize crossfade so combined glass opacity stays constant without flashing brighter',
    ],
  },
  {
    version: '1.13.11',
    date: '2026-12-16',
    title: 'Stop minimizing player sheet at top edge of mini bar',
    changes: [
      'Compute sheet travel distance from invariant overlay, bottom nav, and mini bar heights so the minimizing sheet stops flush at the top of NativeMiniPlayer',
    ],
  },
  {
    version: '1.13.10',
    date: '2026-12-16',
    title: 'Fix cover art distortion when minimizing Android player',
    changes: [
      'Use unclipped window coordinates (positionInWindow + size) for mini and full cover morph rects so the flying cover never squishes when translated off-screen',
    ],
  },
  {
    version: '1.13.9',
    date: '2026-12-16',
    title: 'Match translucent glass mini player look while minimizing',
    changes: [
      'Interpolate Now Playing sheet background alpha from 1.0 down to NATIVE_CHROME_GLASS_ALPHA (0.80) during minimize so it matches the mini player bar seamlessly',
    ],
  },
  {
    version: '1.13.8',
    date: '2026-12-16',
    title: 'Keep solid bar color until mini player fully minimizes',
    changes: [
      'Fade ambient aura with full controls and keep the sheet background solid until reaching the mini player bar before fading out',
    ],
  },
  {
    version: '1.13.7',
    date: '2026-12-16',
    title: 'Eliminate gap between mini player and bottom nav while minimizing',
    changes: [
      'Translate NativeMiniPlayer 1:1 with NativeBottomNavBar during expand/minimize so their shared edge stays flush with zero gap',
    ],
  },
  {
    version: '1.13.6',
    date: '2026-12-16',
    title: 'Eliminate end-of-expand jerk on Android mini player',
    changes: [
      'Set sub-pixel spring visibilityThreshold (0.0005f) and remove final-frame clip mask toggle for buttery smooth full-screen expansion',
    ],
  },
  {
    version: '1.13.5',
    date: '2026-12-16',
    title: 'Sync bottom nav slide-up with player minimize',
    changes: [
      'Clip the expanding/minimizing player sheet to the rising bottom nav bar edge and keep the bottom nav solid while sliding 1:1',
    ],
  },
  {
    version: '1.13.4',
    date: '2026-12-16',
    title: 'YouTube Music-style zero-recomposition cover morph & smooth mini player expand',
    changes: [
      'Eliminated per-frame Compose recompositions during mini player expand/minimize, added GPU flying cover art morph, and pre-warmed the Now Playing sheet',
    ],
  },
  {
    version: '1.13.3',
    date: '2026-12-16',
    title: 'Fix crash when expanding Android mini player',
    changes: [
      "Run player sheet spring animations on Compose's frame clock instead of lifecycleScope",
    ],
  },
  {
    version: '1.13.2',
    date: '2026-12-16',
    title: 'Smooth YouTube Music-style mini player expand & minimize',
    changes: [
      'Added interactive swipe-up drag from the Android mini player and continuous spring-physics expand/minimize transitions for the Now Playing sheet',
    ],
  },
  {
    version: '1.13.1',
    date: '2026-12-15',
    title: 'Remove AI Companion TTS',
    changes: ['Removed unused CompanionTtsPlayer and native TTS JS bridge hooks.'],
  },
  {
    version: '1.13.0',
    date: '2026-12-15',
    title: 'AI Companion Read-Aloud',
    changes: [
      'Added native Android Text-to-Speech bridge for AI Companion read-aloud with automatic audiobook pause',
    ],
  },
  {
    version: '1.12.14',
    date: '2026-12-14',
    title: 'App Version Request Header',
    changes: [
      'Send X-App-Version and User-Agent on native Android HTTP requests for server-side version tracking',
    ],
  },
  {
    version: '1.12.13',
    date: '2026-12-13',
    title: 'Format numeric chapter titles in playback history',
    changes: ['Display numeric chapter titles like 013 as Chapter 13 in Playback Position History'],
  },
  {
    version: '1.12.12',
    date: '2026-12-13',
    title: 'Track sleep timer shake reset and warning tone in history',
    changes: [
      'Record sleep timer shake resets and warning tones in Playback Position History and the History page Listening filter',
    ],
  },
  {
    version: '1.12.11',
    date: '2026-12-13',
    title: 'Play and pause causes in playback history',
    changes: [
      'Show what caused both Play and Pause entries (App, Media button, Keyboard, Sleep timer, Headset, Audio focus, Remote) in Playback Position History',
    ],
  },
  {
    version: '1.12.10',
    date: '2026-12-13',
    title: 'Detailed pause reasons in position history',
    changes: [
      'Record and display specific pause causes (headset disconnect, audio focus loss, media button, sleep timer, remote) in playback position history',
    ],
  },
  {
    version: '1.12.9',
    date: '2026-12-12',
    title: 'Polish audio dialogs, theme corner radius, and sleep fade reset',
    changes: [
      'Synchronize BookAudioOverrideStore, reset sleep fade volume on player close, fix half-dB EQ labels, and align cover border radius with theme corner preset',
    ],
  },
  {
    version: '1.12.8',
    date: '2026-12-12',
    title: 'Harden WebView bridge, ExoPlayer network recovery, and multi-server downloads',
    changes: [
      'Enforce fail-closed origin checks on Android JS bridge and prevent transient Keystore errors from wiping all saved server tokens',
      'Fix ExoPlayer offline network recovery, audio leveling sync, server-switch download cleanup race, and local file info inspection',
    ],
  },
  {
    version: '1.12.7',
    date: '2026-12-12',
    title: 'Audit Low Hygiene, Shared HTTP Pool & Bridge Tests',
    changes: [
      'Share ApiClient OkHttpClient pool for authenticated media streaming with unbounded call timeout, fix EQ band rounding, and bound Android Auto search cache',
      'Sync NativePlayerStateSnapshot fields, prune stale Tink and blanket Media3 ProGuard rules, and expand AudiobookJsBridge unit test coverage',
    ],
  },
  {
    version: '1.12.6',
    date: '2026-12-12',
    title: 'Offline bookmarks, security, theming & player parity',
    changes: [
      'Added full offline bookmark creation, editing, deletion, and background sync queue parity across online and offline players',
      'Fixed sleep timer active preset/caption matching, Android Auto playback & offline search, chapter timeline/auto-scroll, inline shake-to-reset controls, and 0.025x default speed increments',
      'Hardened WebView JS bridge origin verification, main-thread evaluateJavascript dispatch, Android 12+ backup/transfer exclusion rules, and role persistence on token refresh',
      'Aligned default theme to Warm Stone, wired circadian scheduling, chameleon tinting, ambient glow, corner radius presets, and theme-token error banners',
      'Moved loadAndPlayBook disk I/O off the main thread, deferred launch intent handling until views initialize, and reused singleton OfflineSyncStore in OfflineSyncWorker',
    ],
  },
  {
    version: '1.12.5',
    date: '2026-12-12',
    title: 'Instant streaming rewinds',
    changes: [
      'Retain a 2-minute ExoPlayer back-buffer so rewinding while streaming resumes immediately without rebuffering',
    ],
  },
  {
    version: '1.12.4',
    date: '2026-12-12',
    title: 'Audio leveling, download resilience, and sync hardening',
    changes: [
      'Fixed WebView null loudness coercion so unmeasured books do not attenuate by -6 dB',
      'Hardened ProGuard/R8 keep rules, unified APK install state in ApkUpdateController, and added dataSync foreground service timeout recovery',
      "Synced audio 'Set as default' settings to server and fixed offline progress timestamp comparison using Instant parsing",
      'Added optional release keystore signing support in Gradle',
    ],
  },
  {
    version: '1.12.3',
    date: '2026-12-12',
    title: 'Null-safety cleanup',
    changes: [
      'Replace non-null assertions with safe guards in chapter timeline, WebView, and sleep timer dialogs',
    ],
  },
  {
    version: '1.12.2',
    date: '2026-12-12',
    title: 'WebView hardening & HTTP warning',
    changes: [
      'Disable third-party cookies, content access, and mixed content in WebView',
      'Warn when connecting to a non-local server over unencrypted HTTP',
    ],
  },
  {
    version: '1.12.1',
    date: '2026-12-12',
    title: 'Offline sync reliability',
    changes: ['Preserve coroutine cancellation in OfflineSyncWorker'],
  },
  {
    version: '1.12.0',
    date: '2026-12-11',
    title: 'Player File Info',
    changes: [
      'Added a full-screen File Info page to the player overflow menu showing codec, bitrate, sample rate, channels, loudness analysis, and track details.',
      'Added on-device MediaExtractor fallback so offline downloaded audiobooks display technical audio info without a server connection.',
    ],
  },
  {
    version: '1.11.3',
    date: '2026-12-11',
    title: 'Fix Offline Play Spinner',
    changes: [
      'Prevent the player from spinning when hitting play offline with a non-downloaded audiobook selected.',
      'Hide the mini-player on the Offline Downloads screen when the active book is not downloaded on this device.',
    ],
  },
  {
    version: '1.11.2',
    date: '2026-12-11',
    title: 'Multi-version audiobook metadata',
    changes: [
      'Add BookVersionDto and activeVersionId/versions fields to BookDetailDto for multi-version audiobook parity',
    ],
  },
  {
    version: '1.11.1',
    date: '2026-12-11',
    title: 'Sleep timer fade-out in Android player settings',
    changes: [
      'Add Volume Fade Out toggle, slider, and custom seconds input to the native Android player settings Sleep Timer tab',
    ],
  },
  {
    version: '1.11.0',
    date: '2026-12-11',
    title: 'Sleep timer volume fade-out',
    changes: [
      'Gradually lower ExoPlayer volume during the final seconds before the sleep timer pauses playback',
    ],
  },
  {
    version: '1.10.8',
    date: '2026-12-10',
    title: 'Support .opus and .ogg in file chooser',
    changes: ['Added .opus and .ogg extensions and MIME types to the native Android file chooser'],
  },
  {
    version: '1.10.7',
    date: '2026-12-10',
    title: 'Improved Resume Position Sync',
    changes: [
      "Increased background resume sync timeout to 8s for downloaded books so newer cross-device positions aren't missed on cold wake-up",
      'Auto-jump to newer remote positions with a toast notification and pre-jump history entry',
    ],
  },
  {
    version: '1.10.6',
    date: '2026-12-10',
    title: 'Widget cover art update fix',
    changes: [
      'Use server-scoped cover cache in NowPlayingWidget so switching books hits the existing disk cache immediately',
      'Add timeout to widget cover fetch and pass serverId when invalidating cover cache',
    ],
  },
  {
    version: '1.10.5',
    date: '2026-12-09',
    title: 'Fix Offline Downloads Progress Bar',
    changes: [
      'Compute overall book progress across all tracks on the Android Offline Downloads screen instead of using track-local position.',
    ],
  },
  {
    version: '1.10.4',
    date: '2026-12-09',
    title: 'Coroutine safety and error logging',
    changes: [
      'Preserve structured concurrency by adopting suspendRunCatching across media, sync, and UI coroutines',
      'Add warning logs for WebView bridge and offline sync storage failures',
    ],
  },
  {
    version: '1.10.3',
    date: '2026-12-08',
    title: 'Player History Dock Button & Standalone Modals',
    changes: [
      'Replaced Chapters with History in the Android player utility bar (chapters remain accessible via the chapter pill).',
      'Made Chapters, Bookmarks, and Playback Position History individual modals without tabs.',
    ],
  },
  {
    version: '1.10.2',
    date: '2026-12-08',
    title: 'Player Utility Bar Fix',
    changes: ['Fix active Sleep button sublabel color to match its secondary accent highlight.'],
  },
  {
    version: '1.10.1',
    date: '2026-12-08',
    title: 'Remove All Settings link from player settings',
    changes: [
      'Removed the All Settings button and divider from the Android player settings dialog.',
    ],
  },
  {
    version: '1.10.0',
    date: '2026-12-08',
    title: 'Collapsible Settings Panels & Long-Press Skip',
    changes: [
      'Converted Playback and Sleep Timer settings to collapsible panels matching web',
      'Added configurable long-press jump backward/forward, custom skip inputs, and default playback speed',
    ],
  },
  {
    version: '1.9.2',
    date: '2026-12-08',
    title: 'Smart Rewind Info',
    changes: [
      'Add an info button next to Smart Rewind on Resume explaining exact pause-duration tiers and chapter-boundary behavior.',
    ],
  },
  {
    version: '1.9.1',
    date: '2026-12-08',
    title: 'Add 6 Apple-inspired visual themes',
    changes: [
      'Add Cupertino Light, Cupertino Dark, Space Black, Aqua, iPod Classic, and Macintosh Classic with signature duotone secondary accents',
    ],
  },
  {
    version: '1.9.0',
    date: '2026-12-08',
    title: 'Selectable App Icons',
    changes: ['Support 10 selectable launcher icons synced per account from Themes settings.'],
  },
  {
    version: '1.8.5',
    date: '2026-12-08',
    title: 'System-aware default visual themes',
    changes: ['Default new users to Warm Stone in dark mode and Industrial OP-1 in light mode'],
  },
  {
    version: '1.8.4',
    date: '2026-12-08',
    title: 'Keyboard & Login Field Visibility',
    changes: [
      'Prevent software keyboard from covering server setup and login input fields on Android.',
    ],
  },
  {
    version: '1.8.3',
    date: '2026-12-08',
    title: 'Native duotone secondary accent parity',
    changes: [
      'Wire 20 signature duotone secondary accents and auto-derived companion hues across all 72 Android visual themes',
      'Use secondary accent for finished progress bars, sleep timer indicators, and notification/count badges in native Compose chrome',
    ],
  },
  {
    version: '1.8.2',
    date: '2026-12-08',
    title: 'Fix Play Button Blink on App Restore',
    changes: [
      'Prevent the mini and expanded player play button from briefly flashing a buffering spinner when restoring the app or syncing progress while paused.',
    ],
  },
  {
    version: '1.8.1',
    date: '2026-12-08',
    title: 'Fix light theme black bar flash on pull-to-refresh',
    changes: [
      'Sync Android WebView, root container, loading scrim, and window background colors to the active visual theme so pull-to-refresh no longer flashes dark on light themes.',
    ],
  },
  {
    version: '1.8.0',
    date: '2026-12-08',
    title: 'Secondary Accent Parity',
    changes: [
      'Add accentSecondary support to CustomVisualThemePayload, AppVisualTheme, and Chameleon cover tinting',
    ],
  },
  {
    version: '1.7.0',
    date: '2026-12-08',
    title: 'Theme Expansion Wave 2',
    changes: [
      'Add 15 new built-in theme palettes (72 total)',
      'Add dot-matrix, blueprint-grid, and film-grain surface effect parity plus Chameleon & Circadian style support',
    ],
  },
  {
    version: '1.6.2',
    date: '2026-12-08',
    title: 'Compose & Playback Polish',
    changes: [
      'Move cover palette extraction off main thread, isolate 500ms player ticks, and gate hidden WebView JS pushes',
      'Use monotonic clock for sleep timer and add timeout + LRU cache cap to CoverContentProvider',
    ],
  },
  {
    version: '1.6.1',
    date: '2026-12-08',
    title: 'Performance & Reliability Fixes',
    changes: [
      'Sequence progress/session persistence before offline sync flush',
      'Cache downloaded book metadata and pending sync snapshots in memory to eliminate main-thread disk I/O',
    ],
  },
  {
    version: '1.6.0',
    date: '2026-12-08',
    title: '18 New Visual Theme Palettes',
    changes: [
      'Added 18 new native visual theme palettes matching the web Retro & Neon, Atmospheric, and Terminal & IDE expansion',
      'Added forward-compatible surface effect style parsing',
    ],
  },
  {
    version: '1.5.4',
    date: '2026-12-08',
    title: 'Modular Media Service',
    changes: [
      'Decompose AudiobookMediaService into modular remote sync, playback controls, persistence, and session callback helpers',
    ],
  },
  {
    version: '1.5.3',
    date: '2026-12-08',
    title: 'Modular Android Audio & Service Refactor',
    changes: [
      'Refactor MainActivity, AudiobookMediaService, and audio/sleep coordinators into modular helpers',
    ],
  },
  {
    version: '1.5.2',
    date: '2026-12-08',
    title: 'Remove Unused Compose Preview Dependency',
    changes: ['Remove unused Compose tooling-preview dependency'],
  },
  {
    version: '1.5.1',
    date: '2026-12-08',
    title: 'Offline Download Hardening',
    changes: [
      'Harden offline downloads (pre-flight storage check, permanent-error cleanup, 2-book concurrency cap) and migrate OfflineSyncWorker to CoroutineWorker',
    ],
  },
  {
    version: '1.5.0',
    date: '2026-12-08',
    title: 'Configurable Per-Tone Audio Ducking',
    changes: [
      'Added per-tone playback ducking sliders (0% off to 100% mute, default off) for Shake-to-Reset confirmation, Ending Warning, and Headset double-tap rewind tones',
      'Applied configured ducking during both live tone triggers and Preview playback',
    ],
  },
  {
    version: '1.4.14',
    date: '2026-12-07',
    title: 'Right-Side Slider Locks',
    changes: [
      'Added a right-side lock/unlock toggle (locked by default) to all Android player and settings sliders (Playback Speed, Shake Intensity, Tone Loudness, and Vocal EQ).',
    ],
  },
  {
    version: '1.4.13',
    date: '2026-12-07',
    title: 'Keep Shake-to-reset in Player Settings',
    changes: [
      'Remove inline Shake-to-reset toggle and slider from the Sleep Timer dialog so Shake-to-reset lives solely in Player Settings',
    ],
  },
  {
    version: '1.4.12',
    date: '2026-12-07',
    title: 'Player parity: error banner, speed/sound overrides, sleep timer & chapter ticks',
    changes: [
      'Surface dismissible playback error banner in Now Playing and align Sound button active highlight with Web',
      'Add continuous speed slider and Book override / Reset / Set as default controls to Speed and Sound dialogs',
      'Highlight active sleep timer preset, show pause-reset hint & inline Shake-to-reset controls, and draw chapter boundary ticks on book scrubber',
    ],
  },
  {
    version: '1.4.11',
    date: '2026-12-07',
    title: 'Sync Bottom Chrome Insets on Hard Refresh',
    changes: [
      'Expose synchronous getInsetsJson() on the Android WebView JS bridge so hard refreshes apply system bar and bottom chrome heights before first paint.',
    ],
  },
  {
    version: '1.4.10',
    date: '2026-12-07',
    title: 'Fix Bottom Chrome Resume Blink',
    changes: [
      'Fixed a background blink behind the translucent mini-player and bottom navigation bar when restoring the app from minimized',
      'Skipped resume snapshot capture while the expanded player or More sheet overlay is open',
    ],
  },
  {
    version: '1.4.9',
    date: '2026-12-07',
    title: 'Smoother WebView Resume Without Blink',
    changes: [
      'Fixed a race where the 350ms resume snapshot fallback dismissed before WebView surface repaint completed, raised the fallback ceiling to 1000ms, and added instant tap-to-dismiss on first touch.',
    ],
  },
  {
    version: '1.4.8',
    date: '2026-12-07',
    title: 'WebView Reload & Blink Diagnostics',
    changes: [
      'Report Android WebView reload and resume-blink causes (OS renderer kill/crash, Activity recreation, shell cache update, reconnect reload, and resume snapshot timeout) to the web app over the JS bridge for the opt-in diagnostics toast.',
    ],
  },
  {
    version: '1.4.7',
    date: '2026-12-07',
    title: 'Player Transport & Layout Polish',
    changes: [
      'Shifted the Now Playing scrubber and transport controls higher above the bottom utility dock',
      'Replaced skip buttons with circular rewind/forward arrow icons displaying the skip duration inside the ring',
      'Added a theme-aware elevation shadow to the circular Play/Pause button',
    ],
  },
  {
    version: '1.4.6',
    date: '2026-12-07',
    title: 'Minimal player header',
    changes: [
      'Decluttered the Now Playing header by removing the status pill and book clock rows above the cover art, moving offline download into a compact top-bar icon and overflow menu',
      'Unified book remaining time and percentage centered beneath the scrubber to match mobile web',
    ],
  },
  {
    version: '1.4.5',
    date: '2026-12-07',
    title: 'Center Skip Button Tap Highlight',
    changes: [
      'Center Android player rewind and fast-forward tap ripple around the icon and duration label',
    ],
  },
  {
    version: '1.4.4',
    date: '2026-12-07',
    title: 'Clean Multi-Track Chapter Fallback Titles',
    changes: [
      'Automatically cleans multi-track fallback chapter titles by ignoring repeated book-title tags, stripping shared filename prefixes/suffixes, and normalizing bare track numbers',
    ],
  },
  {
    version: '1.4.3',
    date: '2026-12-07',
    title: 'Fix mini-player chapter timeline progress',
    changes: [
      'Unified OfflineChapterTimeline with ChapterTimelineHelper.buildBookTimeline so track-local chapter offsets convert to book-global times and multi-track books synthesize track chapters',
      'Fell back to full-book progress mode when stub or truncated chapter metadata ends before the current playback position instead of clamping to 0:00 / -0:00 and 100%',
    ],
  },
  {
    version: '1.4.2',
    date: '2026-12-07',
    title: 'Fix minimized mini-player progress bar',
    changes: [
      'Replaced Material 3 LinearProgressIndicator in NativeMiniPlayer with a deterministic two-layer Box progress bar matching the web mini-player, with a fallback track color for borderless themes',
    ],
  },
  {
    version: '1.4.1',
    date: '2026-12-07',
    title: 'Frosted translucent bottom chrome',
    changes: [
      'Overlaid native mini player and bottom navigation bar with translucent surfaces and synced WebView frosted-glass blur',
      'Updated the Offline Downloads screen with translucent floating top and bottom bars',
    ],
  },
  {
    version: '1.4.0',
    date: '2026-12-07',
    title: 'Theme Surface & Elevation Parity',
    changes: [
      'Synced global and per-theme border, shadow, radius, and ambient glow settings from the WebView to native Android surfaces.',
    ],
  },
  {
    version: '1.3.0',
    date: '2026-12-07',
    title: 'Coding & Terminal Themes',
    changes: [
      'Added native Android theme palettes for all 16 new coding terminal, editor, and IDE themes (Dracula, Tokyo Night, Catppuccin, Gruvbox, One Dark, Monokai Pro, Solarized Dark, GitHub, Rosé Pine, Kanagawa, VS Code Dark+, and Phosphor Terminal)',
    ],
  },
  {
    version: '1.2.3',
    date: '2026-12-06',
    title: 'Playback History Play & Pause',
    changes: [
      'Record Play and Pause events in Playback Position History alongside seek, skip, and chapter jumps',
    ],
  },
  {
    version: '1.2.2',
    date: '2026-12-06',
    title: 'Open full-res cover art in external viewer',
    changes: [
      "Open full-resolution book cover art from the cover lightbox in Android's native image viewer via FileProvider using the app's auth session and cover cache",
      'Open third-party remote cover previews in the default web browser without sending server auth headers',
    ],
  },
  {
    version: '1.2.1',
    date: '2026-12-06',
    title: 'More Light & Mid-Tone Visual Themes',
    changes: [
      'Added 4 mid-tone themes (Slate Dusk, Warm Taupe, Overcast, Sandstone) and 4 new light themes (Lavender Cloud, Coastal Breeze, Solarized Cream, Nordic Snow)',
    ],
  },
  {
    version: '1.2.0',
    date: '2026-12-06',
    title: 'Unified Offline Mini-Player & Setup Screen Polish',
    changes: [
      'Reuse NativeMiniPlayer in Offline Library for exact online/offline parity',
      'Add brand emblem and card layout to Server Setup screen and cache WOFF2 webfonts offline',
    ],
  },
  {
    version: '1.1.5',
    date: '2026-12-06',
    title: 'Theme & Light-Mode Player Fixes',
    changes: ['Match controls lock overlay and chapter chip styling to active visual theme'],
  },
  {
    version: '1.1.4',
    date: '2026-12-06',
    title: 'Modularize Android server config storage',
    changes: [
      'Split ServerConfigStore into ServerRegistryHelper, BookAudioOverrideStore, and PlayerPreferencesStore',
    ],
  },
  {
    version: '1.1.3',
    date: '2026-12-06',
    title: 'Refactor native player sheet and settings UI',
    changes: ['Modularize OfflineNowPlayingSheet and PlayerSettingsDialog into focused components'],
  },
  {
    version: '1.1.2',
    date: '2026-12-06',
    title: 'Restore resume snapshot overlay',
    changes: [
      'Restore PixelCopy resume snapshot overlay to prevent flash when returning to the app',
    ],
  },
  {
    version: '1.1.1',
    date: '2026-12-06',
    title: 'Remove resume snapshot overlay',
    changes: [
      'Remove PixelCopy resume screenshot overlay for faster app resume and external link launches',
    ],
  },
  {
    version: '1.1.0',
    date: '2026-12-06',
    title: 'OpenID Connect (OIDC) SSO',
    changes: [
      'Added Android SSO sign-in using Chrome Custom Tabs and audiobookserver://auth/sso-callback deep link with single-use token exchange',
    ],
  },
  {
    version: '1.0.9',
    date: '2026-12-06',
    title: 'Instant Full-Screen Player Colors',
    changes: [
      'Pre-warmed and cached cover art ambient palettes when loading the active book cover so the Android full-screen player expands with the final cover colors immediately without an orange flash.',
    ],
  },
  {
    version: '1.0.8',
    date: '2026-12-06',
    title: 'Dynamic Full-Screen Player Backdrop',
    changes: [
      'Enhanced the Android full-screen player ambient cover-art backdrop with wider, more fluid color-wash motion, gentle alpha pulsing, and reduced-motion support while playing.',
    ],
  },
  {
    version: '1.0.7',
    date: '2026-12-06',
    title: 'Scrubber Unlock Icon',
    changes: [
      'Show unlock padlock icon when the Android player scrubber is unlocked to match web.',
    ],
  },
  {
    version: '1.0.6',
    date: '2026-12-06',
    title: 'Collections Icon & Mobile Nav',
    changes: [
      'Added Folders icon for Collections in Android native navigation chrome',
      'Swapped Collections and Downloads in the mobile navigation menu',
    ],
  },
  {
    version: '1.0.5',
    date: '2026-12-06',
    title: 'Center widget rewind icon',
    changes: [
      'Vertically centered the rewind icon on the same centerline as the play/pause icon in the Android home-screen widget.',
    ],
  },
  {
    version: '1.0.4',
    date: '2026-12-06',
    title: 'Center widget play/pause button',
    changes: [
      'Vertically centered the play/pause and rewind controls in the Android home-screen widget.',
    ],
  },
  {
    version: '1.0.3',
    date: '2026-12-06',
    title: 'Sleep Settings Persistence Fix',
    changes: [
      'Fixed Android sleep timer and sleep settings being reset on app resume, service restart, or preference sync.',
      'Preserved exact custom sleep timer seconds across restarts and saved native sleep settings synchronously with debounced sync.',
    ],
  },
  {
    version: '1.0.2',
    date: '2026-12-06',
    title: 'Keystore Auth Storage & Kotlin Warning Cleanup',
    changes: [
      'Migrated AuthTokenStore from deprecated EncryptedSharedPreferences to Android Keystore with AES-256-GCM encryption and removed androidx.security:security-crypto.',
      'Updated deprecated Media3, AndroidX Core KTX, and Compose Material3 Slider APIs and resolved all Android Kotlin compiler warnings.',
    ],
  },
  {
    version: '1.0.1',
    date: '2026-12-06',
    title: 'Remove legacy compatibility shims',
    changes: [
      'Removed legacy string shake-to-reset intensity parsing in favor of numeric 0–100 slider values.',
      'Removed one-time single-server to multi-server storage migrations across server config, auth tokens, downloads, and offline sync.',
    ],
  },
  {
    version: '1.0.0',
    date: '2026-12-05',
    title: 'Initial Release',
    changes: ['Initial 1.0.0 release of the audiobook-server Android app.'],
  },
];
