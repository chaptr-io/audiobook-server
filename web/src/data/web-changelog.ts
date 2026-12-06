export interface WebChangelogEntry {
  version: string;
  date: string;
  title: string;
  changes: string[];
}

export const WEB_CHANGELOG: WebChangelogEntry[] = [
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
