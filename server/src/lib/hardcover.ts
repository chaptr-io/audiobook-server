export { HardcoverClient, normalizeHardcoverToken } from './hardcover/client';
export {
  buildHardcoverAutoMatchQueries,
  computeHardcoverProgressPayload,
  isAudioEdition,
  normalizeHardcoverSearchQuery,
  normalizeIdentifier,
  pickBestEdition,
  scoreBookMatch,
} from './hardcover/matching';
export {
  HARDCOVER_STATUS,
  HardcoverApiError,
  type HardcoverBookCandidate,
  type HardcoverEdition,
  type HardcoverStatusId,
  isHardcoverBookNotFoundError,
} from './hardcover/types';
