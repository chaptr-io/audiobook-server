import type { ApiRequestBody } from '../../lib/api/typed-client';
import type { components } from '../api.generated';

export type ShelfBookItem = components['schemas']['ShelfBookItem'];
export type CollectionSummary = components['schemas']['CollectionSummary'];
export type CollectionDetail = components['schemas']['CollectionDetail'];
export type SmartCollectionCondition = components['schemas']['SmartCollectionCondition'];
export type SmartCollectionRules = NonNullable<components['schemas']['SmartCollectionRules']>;
export type SmartCollectionOptions = components['schemas']['SmartCollectionOptions'];
export type SmartCollectionPreview = components['schemas']['SmartCollectionPreview'];
export type SmartCollectionPreviewItem = components['schemas']['SmartCollectionPreviewItem'];
export type CreateCollectionInput = ApiRequestBody<'/api/collections', 'post'>;
export type UpdateCollectionInput = ApiRequestBody<'/api/collections/{id}', 'patch'>;
