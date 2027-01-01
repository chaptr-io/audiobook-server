export {
  combineProbeAndPathMetadata,
  extractSeriesFromTagTitle,
} from './path-metadata/combine-metadata';
export { extractSharedMultiFileStem } from './path-metadata/multi-file-stem';
export {
  cleanAuthorNameForMatch,
  cleanQueryAuthor,
  cleanQueryTitle,
  extractEmbeddedAsin,
  extractExplicitSequenceFromText,
  isPathBookMediaFile,
  isPlaceholderAuthorTag,
  isPlaceholderTitleTag,
  isStudioOrPublisherAuthorTag,
  normalizeForMatch,
  normalizePathPersonList,
  normalizeSequenceValue,
  stripAudioExtension,
  stripBookMediaExtension,
  tokenizeForMatch,
} from './path-metadata/normalize';
export {
  extractPathMetadataCues,
  isSeriesPlaceholderTitle,
  resolvePathFallbackMetadata,
} from './path-metadata/path-cues';
export {
  parseSeriesCodePrefixedStem,
  stripLeadingIndexFromStem,
} from './path-metadata/series-parsing';
export {
  AUTHOR_ROLE_SUFFIX_PATTERN,
  type PathMetadataCues,
  PLACEHOLDER_AUTHOR_PATTERN,
  type ResolvedPathFallback,
} from './path-metadata/types-and-patterns';
