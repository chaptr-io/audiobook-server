import type { components } from '../api.generated';

export type ChangelogEntry = components['schemas']['ChangelogEntry'];
export type PaginatedChangelogResponse = components['schemas']['PaginatedChangelogResponse'];
export type ChangelogPlatform = PaginatedChangelogResponse['platform'];
