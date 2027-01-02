package com.audiobookserver.app.data

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable

@Serializable
data class UserDto(
    val id: String,
    val username: String,
    val role: String,
    val createdAt: String,
)

@Serializable
data class AuthTokensResponse(
    val accessToken: String,
    val refreshToken: String,
    val expiresIn: Long = 900,
    val sessionId: String,
    val user: UserDto,
)

@Serializable
data class RefreshRequest(
    val refreshToken: String,
    val setCookies: Boolean = false,
)

@OptIn(ExperimentalSerializationApi::class)
@Serializable
data class SsoExchangeRequest(
    val ticket: String,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val deviceName: String? = null,
    val setCookies: Boolean = false,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val codeVerifier: String? = null,
)

@Serializable
data class AuthorRefDto(
    val id: String,
    val name: String,
)

@Serializable
data class BookSeriesRefDto(
    val id: String,
    val name: String,
    val sequence: String? = null,
)

@Serializable
data class ProgressDto(
    val bookId: String,
    val trackId: String? = null,
    val positionSec: Double = 0.0,
    val overallPositionSec: Double? = null,
    val isFinished: Boolean = false,
    val creditDuration: Boolean? = null,
    val finishedAt: String? = null,
    val playbackRate: Float? = null,
    val volumeBoostDb: Int? = null,
    val autoNormalizeEnabled: Boolean? = null,
    val drcEnabled: Boolean? = null,
    val eqPreset: String? = null,
    val eqBands: List<Float>? = null,
    val clientUpdatedAt: String = "",
    val serverUpdatedAt: String = "",
)

@OptIn(ExperimentalSerializationApi::class)
@Serializable
data class UpsertProgressRequest(
    val trackId: String? = null,
    val positionSec: Double,
    val overallPositionSec: Double? = null,
    val isFinished: Boolean = false,
    val creditDuration: Boolean? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val playbackRate: Float? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val volumeBoostDb: Int? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val autoNormalizeEnabled: Boolean? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val drcEnabled: Boolean? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val eqPreset: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val eqBands: List<Float>? = null,
    val updatedAt: String,
)

@Serializable
data class UpsertProgressResponse(
    val applied: Boolean,
    val progress: ProgressDto,
)

@Serializable
data class TrackDto(
    val id: String,
    val bookId: String,
    val filename: String,
    val title: String? = null,
    val trackIndex: Int,
    val durationSec: Double,
    val sizeBytes: Long = 0L,
    val mimeType: String = "audio/mpeg",
    val codec: String? = null,
    val bitrate: Int? = null,
    val sampleRate: Int? = null,
    val channels: Int? = null,
    val fingerprint: String = "",
    val streamUrl: String = "",
    val downloadUrl: String = "",
)

@Serializable
data class ChapterDto(
    val id: String,
    val bookId: String,
    val trackId: String,
    val chapterIndex: Int,
    val title: String,
    val startSec: Double,
    val endSec: Double,
)

@Serializable
data class BookEbookAlignmentSummaryDto(
    val ebookId: String = "",
    val versionId: String = "primary",
    val ebookSha256: String = "",
    val status: String = "ready",
    val cueCount: Int = 0,
    val matchedRatio: Double = 0.0,
    val whisperModel: String? = null,
    val durationMs: Long? = null,
    val updatedAt: String = "",
)

@Serializable
data class BookEbookDto(
    val id: String = "",
    val bookId: String = "",
    val label: String? = null,
    val isPrimary: Boolean = false,
    val format: String = "epub",
    val storageKind: String = "library",
    val filename: String = "book.epub",
    val mimeType: String = "application/epub+zip",
    val sizeBytes: Long = 0L,
    val downloadUrl: String = "",
    val sha256: String = "",
    val source: String = "scan",
    val createdAt: String = "",
    val updatedAt: String = "",
    val alignment: BookEbookAlignmentSummaryDto? = null,
    val readingProgress: ReadingProgressDto? = null,
)

@Serializable
data class ReadingProgressDto(
    val bookId: String,
    val ebookId: String = "",
    val cfi: String? = null,
    val fraction: Double = 0.0,
    val chapterIndex: Int? = null,
    val chapterTitle: String? = null,
    val chapterFraction: Double? = null,
    val ebookSha256: String? = null,
    val clientUpdatedAt: String = "",
    val serverUpdatedAt: String = "",
)

@Serializable
data class ReadingProgressSummaryDto(
    val ebookId: String = "",
    val fraction: Double = 0.0,
    val chapterIndex: Int? = null,
    val chapterTitle: String? = null,
    val serverUpdatedAt: String = "",
)

@Serializable
data class UpsertReadingProgressRequest(
    val cfi: String? = null,
    val fraction: Double = 0.0,
    val chapterIndex: Int? = null,
    val chapterTitle: String? = null,
    val chapterFraction: Double? = null,
    val ebookSha256: String? = null,
    val updatedAt: String? = null,
)

@Serializable
data class UpsertReadingProgressResponse(
    val applied: Boolean = true,
    val readingProgress: ReadingProgressDto,
)

@Serializable
data class BookSummaryDto(
    val id: String,
    val libraryId: String? = null,
    val title: String,
    val subtitle: String? = null,
    val author: String? = null,
    val authors: List<AuthorRefDto> = emptyList(),
    val series: String? = null,
    val seriesIndex: String? = null,
    @kotlinx.serialization.SerialName("seriesList")
    val seriesItems: List<BookSeriesRefDto> = emptyList(),
    val durationSec: Double = 0.0,
    val trackCount: Int = 0,
    val hasAudio: Boolean = true,
    val hasEbook: Boolean = false,
    val ebookCount: Int = 0,
    val ebookFormats: List<String> = emptyList(),
    val readingProgressSummary: ReadingProgressSummaryDto? = null,
    val coverUrl: String? = null,
    val dramatized: Boolean = false,
    val progress: ProgressDto? = null,
)

@Serializable
data class BookmarkDto(
    val id: String,
    val bookId: String,
    val trackId: String? = null,
    val positionSec: Double = 0.0,
    val timeSec: Double = 0.0,
    val title: String? = null,
    val createdAt: String = "",
    val updatedAt: String = "",
)

@Serializable
data class CreateBookmarkRequest(
    val trackId: String? = null,
    val positionSec: Double,
    val timeSec: Double? = null,
    val title: String = "",
)

@Serializable
data class UpdateBookmarkRequest(
    val title: String,
)

@Serializable
data class BookmarksListResponse(
    val items: List<BookmarkDto> = emptyList(),
)

@Serializable
data class BookmarkResponse(
    val bookmark: BookmarkDto,
)

@Serializable
data class PlaybackPositionHistoryEntryDto(
    val id: String,
    val bookId: String,
    val trackId: String? = null,
    val positionSec: Double = 0.0,
    val chapterTitle: String? = null,
    val reason: String = "seek",
    val createdAt: String = "",
)

@Serializable
data class PlaybackHistoryListResponse(
    val items: List<PlaybackPositionHistoryEntryDto> = emptyList(),
)

@Serializable
data class CreatePlaybackHistoryRequest(
    val trackId: String? = null,
    val positionSec: Double,
    val chapterTitle: String? = null,
    val reason: String = "seek",
    val createdAt: String? = null,
)

@Serializable
data class CreatePlaybackHistoryResponse(
    val entry: PlaybackPositionHistoryEntryDto,
    val deduplicated: Boolean = false,
)

@Serializable
data class NativeNavItemDto(
    val key: String,
    val label: String,
    val to: String,
    val isActive: Boolean = false,
    val badge: String? = null,
)

@Serializable
data class NativeNavStateDto(
    val visible: Boolean = false,
    val activeKey: String? = null,
    val primary: List<NativeNavItemDto> = emptyList(),
    val overflow: List<NativeNavItemDto> = emptyList(),
    val hasMoreBadge: Boolean = false,
)

@Serializable
data class BookLoudnessDto(
    val integratedLufs: Double? = null,
    val truePeakDb: Double? = null,
    val lra: Double? = null,
)

@Serializable
data class BookVersionDto(
    val id: String,
    val bookId: String,
    val label: String,
    val format: String,
    val codec: String? = null,
    val bitrate: Int? = null,
    val mono: Boolean = false,
    val isPrimary: Boolean = false,
    val trackCount: Int = 0,
    val totalSizeBytes: Long = 0L,
    val durationSec: Double = 0.0,
    val trashedAt: String? = null,
)

@Serializable
data class BookDetailDto(
    val id: String,
    val libraryId: String? = null,
    val title: String,
    val subtitle: String? = null,
    val author: String? = null,
    val authors: List<AuthorRefDto> = emptyList(),
    val series: String? = null,
    val seriesIndex: String? = null,
    val seriesList: List<BookSeriesRefDto> = emptyList(),
    val durationSec: Double = 0.0,
    val trackCount: Int = 0,
    val hasAudio: Boolean = true,
    val hasEbook: Boolean = false,
    val ebookCount: Int = 0,
    val ebookFormats: List<String> = emptyList(),
    val readingProgressSummary: ReadingProgressSummaryDto? = null,
    val coverUrl: String? = null,
    val dramatized: Boolean = false,
    val missingAt: String? = null,
    val updatedAt: String = "",
    val activeVersionId: String? = null,
    val versions: List<BookVersionDto> = emptyList(),
    val tracks: List<TrackDto> = emptyList(),
    val chapters: List<ChapterDto> = emptyList(),
    val bookmarks: List<BookmarkDto> = emptyList(),
    val progress: ProgressDto? = null,
    val loudness: BookLoudnessDto? = null,
    val ebooks: List<BookEbookDto> = emptyList(),
)

@Serializable
data class BooksPageResponse(
    val total: Int = 0,
    val limit: Int = 50,
    val offset: Int = 0,
    val items: List<BookSummaryDto> = emptyList(),
)

@Serializable
data class LibrarySummaryDto(
    val id: String,
    val name: String,
    val icon: String = "headphones",
    val bookCount: Int = 0,
)

@Serializable
data class LibrariesResponse(
    val items: List<LibrarySummaryDto> = emptyList(),
)

@Serializable
data class SeriesSummaryDto(
    val id: String,
    val name: String,
    val bookCount: Int = 0,
)

@Serializable
data class SeriesListResponse(
    val items: List<SeriesSummaryDto> = emptyList(),
)

@Serializable
data class SeriesDetailDto(
    val id: String,
    val name: String,
    val books: List<BookSummaryDto> = emptyList(),
)

@Serializable
data class AuthorSummaryDto(
    val id: String,
    val name: String,
    val bookCount: Int = 0,
)

@Serializable
data class AuthorsListResponse(
    val items: List<AuthorSummaryDto> = emptyList(),
)

@Serializable
data class AuthorDetailDto(
    val id: String,
    val name: String,
    val books: List<BookSummaryDto> = emptyList(),
)

@Serializable
data class PlayerPreferencesDto(
    val useChapterTrack: Boolean = true,
    val showChapterSkipButtons: Boolean = false,
    val rewindSec: Int = 15,
    val forwardSec: Int = 15,
    val longRewindSec: Int = 300,
    val longForwardSec: Int = 300,
    val smartRewindEnabled: Boolean = false,
    val smartRewindMaxSec: Int = 30,
    val autoPlayNextInSeries: Boolean = true,
    val autoPlayNextIncludeDecimals: Boolean = true,
    val autoNormalizeEnabled: Boolean = true,
    val drcEnabled: Boolean = false,
    val sleepTimerKind: String = "off",
    val sleepTimerMinutes: Int? = null,
    val shakeToResetSleepTimer: Boolean = false,
    val shakeToResetIntensity: Int = 50,
    val shakeToResetWindowSec: Int = 0,
    val sleepTimerResetToneEnabled: Boolean = true,
    val sleepTimerResetTonePreset: String = "soft_chime",
    val sleepTimerResetToneLoudness: Int? = null,
    val sleepTimerResetToneDuckPercent: Int = 0,
    val sleepTimerWarningToneEnabled: Boolean = false,
    val sleepTimerWarningLeadSec: Int = 30,
    val sleepTimerWarningTonePreset: String = "soft_chime",
    val sleepTimerWarningToneLoudness: Int? = null,
    val sleepTimerWarningToneDuckPercent: Int = 0,
    val sleepTimerFadeOutEnabled: Boolean = false,
    val sleepTimerFadeOutSec: Int = 30,
    val headsetRewindToneEnabled: Boolean = false,
    val headsetRewindTonePreset: String = "soft_ping",
    val headsetRewindToneLoudness: Int? = null,
    val headsetRewindToneDuckPercent: Int = 0,
    val eqPreset: String = "off",
    val eqBands: List<Float> = listOf(0f, 0f, 0f, 0f, 0f),
    val defaultPlaybackRate: Float = 1.0f,
    val defaultVolumeBoostDb: Int = 0,
    val updatedAt: String? = null,
) {
    fun toUpdateRequest(): UpdatePlayerPreferencesRequest = UpdatePlayerPreferencesRequest(
        useChapterTrack = useChapterTrack,
        showChapterSkipButtons = showChapterSkipButtons,
        rewindSec = rewindSec,
        forwardSec = forwardSec,
        longRewindSec = longRewindSec,
        longForwardSec = longForwardSec,
        smartRewindEnabled = smartRewindEnabled,
        smartRewindMaxSec = smartRewindMaxSec,
        autoPlayNextInSeries = autoPlayNextInSeries,
        autoPlayNextIncludeDecimals = autoPlayNextIncludeDecimals,
        autoNormalizeEnabled = autoNormalizeEnabled,
        drcEnabled = drcEnabled,
        shakeToResetSleepTimer = shakeToResetSleepTimer,
        shakeToResetIntensity = shakeToResetIntensity,
        shakeToResetWindowSec = shakeToResetWindowSec,
        sleepTimerResetToneEnabled = sleepTimerResetToneEnabled,
        sleepTimerResetTonePreset = sleepTimerResetTonePreset,
        sleepTimerResetToneLoudness = sleepTimerResetToneLoudness,
        sleepTimerResetToneDuckPercent = sleepTimerResetToneDuckPercent,
        sleepTimerWarningToneEnabled = sleepTimerWarningToneEnabled,
        sleepTimerWarningLeadSec = sleepTimerWarningLeadSec,
        sleepTimerWarningTonePreset = sleepTimerWarningTonePreset,
        sleepTimerWarningToneLoudness = sleepTimerWarningToneLoudness,
        sleepTimerWarningToneDuckPercent = sleepTimerWarningToneDuckPercent,
        sleepTimerFadeOutEnabled = sleepTimerFadeOutEnabled,
        sleepTimerFadeOutSec = sleepTimerFadeOutSec,
        headsetRewindToneEnabled = headsetRewindToneEnabled,
        headsetRewindTonePreset = headsetRewindTonePreset,
        headsetRewindToneLoudness = headsetRewindToneLoudness,
        headsetRewindToneDuckPercent = headsetRewindToneDuckPercent,
        eqPreset = eqPreset,
        eqBands = eqBands,
        defaultPlaybackRate = defaultPlaybackRate,
        defaultVolumeBoostDb = defaultVolumeBoostDb,
    )
}

@Serializable
data class NextInSeriesBookDto(
    val id: String,
    val title: String,
    val author: String? = null,
    val series: String? = null,
    val seriesIndex: String? = null,
    val coverUrl: String? = null,
    val durationSec: Double = 0.0,
    val dramatized: Boolean = false,
    val isFinished: Boolean = false,
)

@Serializable
data class NextInSeriesResponse(
    val book: NextInSeriesBookDto? = null,
)

@Serializable
data class UpdatePlayerPreferencesRequest(
    val useChapterTrack: Boolean = true,
    val showChapterSkipButtons: Boolean = false,
    val rewindSec: Int = 15,
    val forwardSec: Int = 15,
    val longRewindSec: Int = 300,
    val longForwardSec: Int = 300,
    val smartRewindEnabled: Boolean = false,
    val smartRewindMaxSec: Int = 30,
    val autoPlayNextInSeries: Boolean = true,
    val autoPlayNextIncludeDecimals: Boolean = true,
    val autoNormalizeEnabled: Boolean = true,
    val drcEnabled: Boolean = false,
    val shakeToResetSleepTimer: Boolean = false,
    val shakeToResetIntensity: Int = 50,
    val shakeToResetWindowSec: Int = 0,
    val sleepTimerResetToneEnabled: Boolean = true,
    val sleepTimerResetTonePreset: String = "soft_chime",
    val sleepTimerResetToneLoudness: Int? = null,
    val sleepTimerResetToneDuckPercent: Int = 0,
    val sleepTimerWarningToneEnabled: Boolean = false,
    val sleepTimerWarningLeadSec: Int = 30,
    val sleepTimerWarningTonePreset: String = "soft_chime",
    val sleepTimerWarningToneLoudness: Int? = null,
    val sleepTimerWarningToneDuckPercent: Int = 0,
    val sleepTimerFadeOutEnabled: Boolean = false,
    val sleepTimerFadeOutSec: Int = 30,
    val headsetRewindToneEnabled: Boolean = false,
    val headsetRewindTonePreset: String = "soft_ping",
    val headsetRewindToneLoudness: Int? = null,
    val headsetRewindToneDuckPercent: Int = 0,
    val eqPreset: String = "off",
    val eqBands: List<Float> = listOf(0f, 0f, 0f, 0f, 0f),
    val defaultPlaybackRate: Float = 1.0f,
    val defaultVolumeBoostDb: Int = 0,
)

@Serializable
data class ListeningSessionRequest(
    val id: String,
    val bookId: String,
    val startedAt: String,
    val endedAt: String,
    val durationSec: Double,
    val startPositionSec: Double,
    val endPositionSec: Double,
    val playbackRate: Float = 1.0f,
)

@Serializable
data class UpsertListeningSessionBody(
    val bookId: String,
    val startedAt: String,
    val endedAt: String,
    val timeListeningSec: Double,
    val startPositionSec: Double,
    val endPositionSec: Double,
    val playbackRate: Float = 1.0f,
)

@Serializable
data class LastPlayedSnapshot(
    val bookId: String,
    val title: String,
    val author: String = "",
    val trackId: String,
    val trackIndex: Int = 0,
    val positionSec: Double = 0.0,
    val durationSec: Double = 0.0,
    val chapterTitle: String? = null,
    val overallPositionSec: Double = 0.0,
    val overallDurationSec: Double = 0.0,
    val isPlaying: Boolean = false,
    val coverVersion: String? = null,
    val activeVersionId: String? = null,
)

@Serializable
data class NativePlayerStateSnapshot(
    val bookId: String? = null,
    val activeVersionId: String? = null,
    val trackIndex: Int = 0,
    val trackId: String? = null,
    val currentTime: Double = 0.0,
    val duration: Double = 0.0,
    val isPlaying: Boolean = false,
    val isBuffering: Boolean = false,
    val playbackRate: Float = 1.0f,
    val defaultPlaybackRate: Float = 1.0f,
    val volumeBoostDb: Int = 0,
    val defaultVolumeBoostDb: Int = 0,
    val autoNormalizeEnabled: Boolean = true,
    val defaultAutoNormalizeEnabled: Boolean = true,
    val drcEnabled: Boolean = false,
    val defaultDrcEnabled: Boolean = false,
    val bookLoudnessLufs: Double? = null,
    val eqPreset: String = "off",
    val eqBands: List<Float> = listOf(0f, 0f, 0f, 0f, 0f),
    val defaultEqPreset: String = "off",
    val defaultEqBands: List<Float> = listOf(0f, 0f, 0f, 0f, 0f),
    val hasBookRateOverride: Boolean = false,
    val hasBookBoostOverride: Boolean = false,
    val hasBookLevelingOverride: Boolean = false,
    val hasBookEqOverride: Boolean = false,
    val sleepTimerKind: String = "off",
    val sleepRemainingSec: Int? = null,
    val sleepDurationSec: Int? = null,
    val rewindSec: Int = 15,
    val forwardSec: Int = 15,
    val longRewindSec: Int = 300,
    val longForwardSec: Int = 300,
    val useChapterTrack: Boolean = true,
    val progress: ProgressDto? = null,
    val isPlayingLocal: Boolean = false,
    val bookmarkReturnOverallSec: Double? = null,
    val bookmarkReturnTitle: String? = null,
    val playbackError: String? = null,
)

@Serializable
data class DownloadedBookRecord(
    val book: BookDetailDto,
    val downloadedAt: String,
    val totalBytes: Long,
    val trackFiles: Map<String, String> = emptyMap(),
    val ebookFiles: Map<String, String> = emptyMap(),
    val alignmentFiles: Map<String, String> = emptyMap(),
    val libraryName: String? = null,
)

@Serializable
data class DownloadTrackDigestDto(
    val id: String,
    val fingerprint: String = "",
    val sizeBytes: Long = 0L,
    val durationSec: Double = 0.0,
    val filename: String? = null,
    val title: String? = null,
    val codec: String? = null,
    val mimeType: String? = null,
)

fun TrackDto.toDownloadDigest(): DownloadTrackDigestDto = DownloadTrackDigestDto(
    id = id,
    fingerprint = fingerprint,
    sizeBytes = sizeBytes,
    durationSec = durationSec,
    filename = filename.takeIf { it.isNotBlank() },
    title = title,
    codec = codec,
    mimeType = mimeType.takeIf { it.isNotBlank() },
)

@Serializable
data class BookDownloadStateDto(
    val bookId: String,
    val title: String,
    val author: String? = null,
    val coverUrl: String? = null,
    val durationSec: Double = 0.0,
    val status: String,
    val bytesDownloaded: Long = 0L,
    val totalBytes: Long = 0L,
    val error: String? = null,
    val downloadedAt: String? = null,
    val progress: ProgressDto? = null,
    val readingProgressSummary: ReadingProgressSummaryDto? = null,
    val hasAudio: Boolean = true,
    val hasEbook: Boolean = false,
    val ebookCount: Int = 0,
    val tracks: List<DownloadTrackDigestDto> = emptyList(),
    val libraryId: String? = null,
    val series: String? = null,
    val seriesId: String? = null,
    val seriesIndex: String? = null,
    val dramatized: Boolean = false,
)

@Serializable
data class DownloadProgressUpdateDto(
    val bookId: String,
    val bytesDownloaded: Long,
    val totalBytes: Long,
)

@Serializable
data class DownloadsSnapshotDto(
    val items: List<BookDownloadStateDto> = emptyList(),
    val totalBytes: Long = 0L,
    val availableBytes: Long? = null,
    val pendingSyncCount: Int = 0,
)

@Serializable
data class PendingProgressEntry(
    val bookId: String,
    val request: UpsertProgressRequest,
)

@Serializable
data class PendingBookmarkOp(
    val id: String,
    val bookId: String,
    val op: String, // "create" | "update" | "delete"
    val bookmarkId: String,
    val trackId: String? = null,
    val positionSec: Double? = null,
    val timeSec: Double? = null,
    val title: String? = null,
    val createdAt: String,
)

@Serializable
data class PendingReadingProgressEntry(
    val bookId: String,
    val ebookId: String,
    val request: UpsertReadingProgressRequest,
)

@Serializable
data class OfflineSyncQueueSnapshot(
    val pendingProgress: Map<String, PendingProgressEntry> = emptyMap(),
    val pendingReadingProgress: Map<String, PendingReadingProgressEntry> = emptyMap(),
    val pendingSessions: List<ListeningSessionRequest> = emptyList(),
    val pendingPreferences: PlayerPreferencesDto? = null,
    val pendingBookmarks: List<PendingBookmarkOp> = emptyList(),
)

@Serializable
data class PlaybackActivityEventRequest(
    val event: String,
    val bookId: String,
    val bookTitle: String,
    val trackId: String? = null,
    val positionSec: Double? = null,
    val overallPositionSec: Double? = null,
    val chapterTitle: String? = null,
    val sleepTimerLabel: String? = null,
    val remainingSecBeforeReset: Int? = null,
    val pauseReason: String? = null,
    val device: String = "android",
    val occurredAt: String? = null,
)

@Serializable
data class PlaybackActivityEventResponse(
    val recorded: Boolean = false,
)
