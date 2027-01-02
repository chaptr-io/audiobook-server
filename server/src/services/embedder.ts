export { copyFileWithProgress, flushFileData } from '../lib/file-transfer';
export { MetadataEmbedder } from './embedder/manager';
export {
  buildMutagenTagPayload,
  computeTagIoProgress,
  parseProcIoCounters,
  resolveEmbedCoverPath,
  runMutagenTag,
} from './embedder/mutagen';
export {
  cleanupOrphanedTrackEmbedTemps,
  removeFileWithRetry,
  remuxMp4Container,
} from './embedder/remux';
