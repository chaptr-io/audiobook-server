import type { ApiRequestBody } from '../../lib/api/typed-client';
import type { components } from '../api.generated';

export type ShelfBookItem = components['schemas']['ShelfBookItem'];
export type CollectionSummary = components['schemas']['CollectionSummary'];
export type CollectionDetail = components['schemas']['CollectionDetail'];
export type CreateCollectionInput = ApiRequestBody<'/api/collections', 'post'>;
export type UpdateCollectionInput = ApiRequestBody<'/api/collections/{id}', 'patch'>;
