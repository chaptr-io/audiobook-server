export { compareAppVersions } from '../lib/app-version';

export interface AndroidChangelogEntry {
  version: string;
  date: string;
  title: string;
  changes: string[];
}

export const ANDROID_CHANGELOG: AndroidChangelogEntry[] = [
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
