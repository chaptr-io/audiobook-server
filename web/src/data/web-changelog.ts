export interface WebChangelogEntry {
  version: string;
  date: string;
  title: string;
  changes: string[];
}

export const WEB_CHANGELOG: WebChangelogEntry[] = [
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

export { WEB_APP_VERSION } from '../lib/app-version';
