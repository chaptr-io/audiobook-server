export { compareAppVersions } from '../lib/app-version';

export interface AndroidChangelogEntry {
  version: string;
  date: string;
  title: string;
  changes: string[];
}

export const ANDROID_CHANGELOG: AndroidChangelogEntry[] = [
  {
    version: '1.0.0',
    date: '2026-12-05',
    title: 'Initial Release',
    changes: [
      'Initial 1.0.0 release of the audiobook-server Android app.',
    ],
  },
];
