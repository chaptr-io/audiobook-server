import type { components } from '../api.generated';

export type Progress = components['schemas']['Progress'];
export type PlaybackPositionHistoryEntry = components['schemas']['PlaybackPositionHistoryEntry'];
export type PlaybackPositionHistoryReason = PlaybackPositionHistoryEntry['reason'];
export type EqPreset = NonNullable<Progress['eqPreset']>;
export type Track = components['schemas']['Track'];
export type DownloadCheckItem = components['schemas']['DownloadCheckItem'];
export type DownloadCheckResponse = components['schemas']['DownloadCheckResponse'];
export type LibraryFile = components['schemas']['LibraryFile'];
export type LibraryDirectoryEntry = components['schemas']['LibraryDirectoryEntry'];
export type LibraryParentDirectory = components['schemas']['LibraryParentDirectory'];
export type Chapter = components['schemas']['Chapter'];
export type Bookmark = components['schemas']['Bookmark'];

export type SleepTimerKind = 'off' | 'minutes' | 'end_of_chapter';
export type ShakeIntensity = number;

export type CustomSearchLink = components['schemas']['CustomSearchLink'];
export type SearchLinkLayoutItem = components['schemas']['SearchLinkLayoutItem'];
export type HomeSectionItem = components['schemas']['HomeSectionItem'];
export type PlayerPreferences = components['schemas']['PlayerPreferences'];
export type TonePreset = PlayerPreferences['sleepTimerResetTonePreset'];
export type SingleTonePreset = PlayerPreferences['headsetRewindTonePreset'];
