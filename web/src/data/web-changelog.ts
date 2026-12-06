export interface WebChangelogEntry {
  version: string;
  date: string;
  title: string;
  changes: string[];
}

export const WEB_CHANGELOG: WebChangelogEntry[] = [
  {
    version: '1.0.0',
    date: '2026-12-05',
    title: 'Initial Release',
    changes: [
      'Initial 1.0.0 release of the audiobook-server web app.',
    ],
  },
];

export { WEB_APP_VERSION } from '../lib/app-version';
