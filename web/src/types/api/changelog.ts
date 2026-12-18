export type ChangelogPlatform = 'web' | 'android';

export interface ChangelogEntry {
  version: string;
  date: string;
  title: string;
  changes: string[];
}

export interface PaginatedChangelogResponse {
  platform: ChangelogPlatform;
  items: ChangelogEntry[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  latestWebVersion: string | null;
  latestAndroidVersion: string | null;
}
