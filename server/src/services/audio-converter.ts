export {
  buildAudioCodecArgs,
  buildConcatList,
  buildFfmetadata,
  canStreamCopyToM4b,
  canStreamCopyToOpusM4b,
  createFfmpegProgressParser,
} from './audio-converter/ffmpeg';
export {
  planOpusEncodingChunks,
  resolveOpusEncodeConcurrency,
  runParallelOpusEncode,
} from './audio-converter/opus-parallel';
export {
  cleanupPreparedBookConversion,
  convertBookAudio,
  copyAndFinalizeBookAudio,
  prepareAndEncodeBookAudio,
} from './audio-converter/pipeline';
export {
  generateConvertPreview,
  getBatchConvertSourceInfo,
  getConvertSourceInfo,
} from './audio-converter/source-info';
export type {
  ConvertBitratePreset,
  ConvertBookProgress,
  ConvertBookResult,
  ConvertOriginalHandling,
  ConvertTargetFormat,
  ParallelOpusProgressUpdate,
} from './audio-converter/types';
