import type { ApiRequestBody, ApiResponse } from '../../lib/api/typed-client';
import type { components } from '../api.generated';

export type HardcoverSettings = components['schemas']['HardcoverSettings'];
export type UpdateHardcoverSettingsInput = ApiRequestBody<'/api/hardcover/settings', 'put'>;
export type HardcoverSearchCandidate = ApiResponse<'/api/hardcover/search', 'get'>['items'][number];
export type HardcoverEdition = HardcoverSearchCandidate['editions'][number];
export type HardcoverBookMapping = components['schemas']['HardcoverBookMapping'];
export type BookHardcoverStatusResponse = ApiResponse<'/api/hardcover/books/{bookId}', 'get'>;
export type HardcoverManualMatchInput = ApiRequestBody<
  '/api/hardcover/books/{bookId}/match',
  'put'
>;
