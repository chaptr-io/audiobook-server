package com.audiobookserver.app.media

import com.audiobookserver.app.data.ProgressDto
import com.audiobookserver.app.data.TrackDto
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class ProgressSyncManagerTest {

    @Test
    fun `ignores short sessions under 5 seconds and clamps huge deltas`() {
        var now = 10_000L
        val mgr = ProgressSyncManager { now }

        mgr.onPlayStarted("book-1", 100.0)
        now += 3_000L
        assertNull(mgr.buildFlushPayload(103.0, force = true, clearAfter = true))

        // Start a real session and test 60s single-delta clamp
        mgr.onPlayStarted("book-1", 100.0)
        now += 300_000L // simulate OS sleep
        val payload = mgr.buildFlushPayload(160.0, force = true, clearAfter = true)
        assertNotNull(payload)
        assertEquals(60.0, payload!!.durationSec, 0.01)
    }

    @Test
    fun `coalesces pauses under 5 minutes into same session`() {
        var now = 10_000L
        val mgr = ProgressSyncManager { now }

        mgr.onPlayStarted("book-1", 0.0)
        val firstId = mgr.activeSession?.id
        now += 10_000L
        mgr.onPaused()

        // Resume 2 minutes later -> same session ID
        now += 120_000L
        mgr.onPlayStarted("book-1", 10.0)
        assertEquals(firstId, mgr.activeSession?.id)

        // Resume 6 minutes after pause -> new session ID
        mgr.onPaused()
        now += 360_000L
        mgr.onPlayStarted("book-1", 10.0)
        assert(mgr.activeSession?.id != firstId)
    }

    @Test
    fun `resolveSafeSyncPosition skips empty media items and preserves last valid position when idle`() {
        assertNull(
            resolveSafeSyncPosition(
                mediaItemCount = 0,
                isPlayerIdle = true,
                reportedTrackIndex = 0,
                reportedPositionSec = 0.0,
                lastValidTrackIndex = 0,
                lastValidPositionSec = 420.0,
                trackCount = 3,
            )
        )

        assertEquals(
            SafeSyncPosition(trackIndex = 1, positionSec = 420.0),
            resolveSafeSyncPosition(
                mediaItemCount = 3,
                isPlayerIdle = true,
                reportedTrackIndex = 0,
                reportedPositionSec = 0.0,
                lastValidTrackIndex = 1,
                lastValidPositionSec = 420.0,
                trackCount = 3,
            )
        )

        assertNull(
            resolveSafeSyncPosition(
                mediaItemCount = 3,
                isPlayerIdle = true,
                reportedTrackIndex = 0,
                reportedPositionSec = 0.0,
                lastValidTrackIndex = null,
                lastValidPositionSec = null,
                trackCount = 3,
            )
        )

        assertEquals(
            SafeSyncPosition(trackIndex = 0, positionSec = 0.0),
            resolveSafeSyncPosition(
                mediaItemCount = 3,
                isPlayerIdle = false,
                reportedTrackIndex = 0,
                reportedPositionSec = 0.0,
                lastValidTrackIndex = 1,
                lastValidPositionSec = 420.0,
                trackCount = 3,
            )
        )

        assertEquals(
            SafeSyncPosition(trackIndex = 2, positionSec = 999.0),
            resolveSafeSyncPosition(
                mediaItemCount = 0,
                isPlayerIdle = true,
                reportedTrackIndex = 0,
                reportedPositionSec = 0.0,
                lastValidTrackIndex = 0,
                lastValidPositionSec = 0.0,
                trackCount = 3,
                overrideTrackIndex = 2,
                overridePositionSec = 999.0,
            )
        )
    }

    @Test
    fun `parseIsoEpochMs parses valid ISO timestamps and rejects blank or invalid`() {
        assertNull(parseIsoEpochMs(null))
        assertNull(parseIsoEpochMs("   "))
        assertNull(parseIsoEpochMs("not-a-timestamp"))
        assertNotNull(parseIsoEpochMs("2026-11-26T00:00:00Z"))
    }

    @Test
    fun `resolveRemoteProgressDecision adopts newer web progress on same and different track`() {
        val localMs = parseIsoEpochMs("2026-11-26T00:00:00Z")
        val sameTrackRemote = ProgressDto(
            bookId = "book-1",
            trackId = "track-1",
            positionSec = 1250.0,
            isFinished = false,
            clientUpdatedAt = "2026-11-26T00:15:00Z",
            serverUpdatedAt = "2026-11-26T00:15:01Z",
        )
        assertEquals(
            RemoteProgressDecision.SeekTo(trackId = "track-1", positionSec = 1250.0),
            resolveRemoteProgressDecision(
                mode = RemoteProgressMode.PASSIVE_SYNC,
                localTrackId = "track-1",
                localPositionSec = 300.0,
                localWasFinished = false,
                hasUnsyncedLocalChange = false,
                localUpdatedAtMs = localMs,
                remoteProgress = sameTrackRemote,
            ),
        )
        assertEquals(
            RemoteProgressDecision.SeekTo(trackId = "track-1", positionSec = 1250.0),
            resolveRemoteProgressDecision(
                mode = RemoteProgressMode.RESUME_PLAYBACK,
                localTrackId = "track-1",
                localPositionSec = 300.0,
                localWasFinished = false,
                hasUnsyncedLocalChange = false,
                localUpdatedAtMs = localMs,
                remoteProgress = sameTrackRemote,
            ),
        )

        val crossTrackRemote = ProgressDto(
            bookId = "book-1",
            trackId = "track-2",
            positionSec = 300.0,
            isFinished = false,
            clientUpdatedAt = "2026-11-26T00:15:00Z",
        )
        assertEquals(
            RemoteProgressDecision.SeekTo(trackId = "track-2", positionSec = 300.0),
            resolveRemoteProgressDecision(
                mode = RemoteProgressMode.PASSIVE_SYNC,
                localTrackId = "track-1",
                localPositionSec = 300.0,
                localWasFinished = false,
                hasUnsyncedLocalChange = false,
                localUpdatedAtMs = localMs,
                remoteProgress = crossTrackRemote,
            ),
        )
    }

    @Test
    fun `resolveRemoteProgressDecision preserves newer local or offline changes`() {
        val remote = ProgressDto(
            bookId = "book-1",
            trackId = "track-1",
            positionSec = 600.0,
            isFinished = false,
            clientUpdatedAt = "2026-11-26T00:10:00Z",
        )
        val newerLocalMs = parseIsoEpochMs("2026-11-26T00:15:00Z")
        val equalLocalMs = parseIsoEpochMs("2026-11-26T00:10:00Z")

        assertEquals(
            RemoteProgressDecision.KeepLocal,
            resolveRemoteProgressDecision(
                mode = RemoteProgressMode.RESUME_PLAYBACK,
                localTrackId = "track-1",
                localPositionSec = 900.0,
                localWasFinished = false,
                hasUnsyncedLocalChange = true,
                localUpdatedAtMs = newerLocalMs,
                remoteProgress = remote,
            ),
        )
        assertEquals(
            RemoteProgressDecision.KeepLocal,
            resolveRemoteProgressDecision(
                mode = RemoteProgressMode.PASSIVE_SYNC,
                localTrackId = "track-1",
                localPositionSec = 900.0,
                localWasFinished = false,
                hasUnsyncedLocalChange = true,
                localUpdatedAtMs = equalLocalMs,
                remoteProgress = remote,
            ),
        )
        assertEquals(
            RemoteProgressDecision.KeepLocal,
            resolveRemoteProgressDecision(
                mode = RemoteProgressMode.RESUME_PLAYBACK,
                localTrackId = "track-1",
                localPositionSec = 900.0,
                localWasFinished = false,
                hasUnsyncedLocalChange = false,
                localUpdatedAtMs = newerLocalMs,
                remoteProgress = remote,
            ),
        )
    }

    @Test
    fun `resolveRemoteProgressDecision handles remote reset and finish differently in passive vs resume mode`() {
        val localMs = parseIsoEpochMs("2026-11-26T00:00:00Z")
        val resetRemote = ProgressDto(
            bookId = "book-1",
            trackId = null,
            positionSec = 0.0,
            isFinished = false,
            clientUpdatedAt = "2026-11-26T00:15:00Z",
        )
        val finishedRemote = ProgressDto(
            bookId = "book-1",
            trackId = "track-2",
            positionSec = 1800.0,
            isFinished = true,
            clientUpdatedAt = "2026-11-26T00:15:00Z",
        )

        assertEquals(
            RemoteProgressDecision.ClearPausedPlayer,
            resolveRemoteProgressDecision(
                mode = RemoteProgressMode.PASSIVE_SYNC,
                localTrackId = "track-1",
                localPositionSec = 400.0,
                localWasFinished = false,
                hasUnsyncedLocalChange = false,
                localUpdatedAtMs = localMs,
                remoteProgress = resetRemote,
            ),
        )
        assertEquals(
            RemoteProgressDecision.ClearPausedPlayer,
            resolveRemoteProgressDecision(
                mode = RemoteProgressMode.PASSIVE_SYNC,
                localTrackId = "track-2",
                localPositionSec = 1700.0,
                localWasFinished = false,
                hasUnsyncedLocalChange = false,
                localUpdatedAtMs = localMs,
                remoteProgress = finishedRemote,
            ),
        )
        assertEquals(
            RemoteProgressDecision.KeepLocal,
            resolveRemoteProgressDecision(
                mode = RemoteProgressMode.PASSIVE_SYNC,
                localTrackId = "track-2",
                localPositionSec = 1800.0,
                localWasFinished = true,
                hasUnsyncedLocalChange = false,
                localUpdatedAtMs = localMs,
                remoteProgress = finishedRemote,
            ),
        )

        assertEquals(
            RemoteProgressDecision.SeekTo(trackId = null, positionSec = 0.0),
            resolveRemoteProgressDecision(
                mode = RemoteProgressMode.RESUME_PLAYBACK,
                localTrackId = "track-1",
                localPositionSec = 400.0,
                localWasFinished = false,
                hasUnsyncedLocalChange = false,
                localUpdatedAtMs = localMs,
                remoteProgress = resetRemote,
            ),
        )
        assertEquals(
            RemoteProgressDecision.SeekTo(trackId = null, positionSec = 0.0),
            resolveRemoteProgressDecision(
                mode = RemoteProgressMode.RESUME_PLAYBACK,
                localTrackId = "track-2",
                localPositionSec = 1700.0,
                localWasFinished = false,
                hasUnsyncedLocalChange = false,
                localUpdatedAtMs = localMs,
                remoteProgress = finishedRemote,
            ),
        )
    }

    @Test
    fun `resolveRemoteProgressDecision ignores small differences within tolerance on same track`() {
        val localMs = parseIsoEpochMs("2026-11-26T00:00:00Z")
        val remote = ProgressDto(
            bookId = "book-1",
            trackId = "track-1",
            positionSec = 101.5,
            isFinished = false,
            clientUpdatedAt = "2026-11-26T00:05:00Z",
        )
        assertEquals(
            RemoteProgressDecision.KeepLocal,
            resolveRemoteProgressDecision(
                mode = RemoteProgressMode.PASSIVE_SYNC,
                localTrackId = "track-1",
                localPositionSec = 100.0,
                localWasFinished = false,
                hasUnsyncedLocalChange = false,
                localUpdatedAtMs = localMs,
                remoteProgress = remote,
            ),
        )
    }

    @Test
    fun `shouldSkipMiniPlayerRestore skips finished books online and offline`() {
        val finished = ProgressDto(
            bookId = "book-1",
            trackId = "track-2",
            positionSec = 1800.0,
            isFinished = true,
            clientUpdatedAt = "2026-11-26T00:15:00Z",
        )
        assertEquals(true, shouldSkipMiniPlayerRestore(finished, hasFetchedRemote = true))
        assertEquals(true, shouldSkipMiniPlayerRestore(finished, hasFetchedRemote = false))
    }

    @Test
    fun `shouldSkipMiniPlayerRestore skips reset or null remote progress but preserves offline fallback`() {
        val reset = ProgressDto(
            bookId = "book-1",
            trackId = null,
            positionSec = 0.0,
            isFinished = false,
            clientUpdatedAt = "2026-11-26T00:15:00Z",
        )
        val inProgress = ProgressDto(
            bookId = "book-1",
            trackId = "track-1",
            positionSec = 240.0,
            isFinished = false,
            clientUpdatedAt = "2026-11-26T00:15:00Z",
        )
        assertEquals(true, shouldSkipMiniPlayerRestore(reset, hasFetchedRemote = true))
        assertEquals(true, shouldSkipMiniPlayerRestore(null, hasFetchedRemote = true))
        assertEquals(false, shouldSkipMiniPlayerRestore(null, hasFetchedRemote = false))
        assertEquals(false, shouldSkipMiniPlayerRestore(inProgress, hasFetchedRemote = true))
        assertEquals(false, shouldSkipMiniPlayerRestore(inProgress, hasFetchedRemote = false))
    }

    @Test
    fun `resolveResumePlayStrategy starts local playback immediately without blocking on network`() {
        assertEquals(
            ResumePlayStrategy.PLAY_IMMEDIATELY_AND_SYNC_IN_BACKGROUND,
            resolveResumePlayStrategy(
                isLocalPlayback = true,
                skipRemoteSync = false,
                hasActiveNetwork = true,
                recentlyUnreachable = false,
            ),
        )
        assertEquals(
            ResumePlayStrategy.PLAY_IMMEDIATELY_NO_SYNC,
            resolveResumePlayStrategy(
                isLocalPlayback = true,
                skipRemoteSync = false,
                hasActiveNetwork = true,
                recentlyUnreachable = true,
            ),
        )
        assertEquals(
            ResumePlayStrategy.PLAY_IMMEDIATELY_NO_SYNC,
            resolveResumePlayStrategy(
                isLocalPlayback = true,
                skipRemoteSync = true,
                hasActiveNetwork = true,
                recentlyUnreachable = false,
            ),
        )
        assertEquals(
            ResumePlayStrategy.PLAY_IMMEDIATELY_NO_SYNC,
            resolveResumePlayStrategy(
                isLocalPlayback = true,
                skipRemoteSync = false,
                hasActiveNetwork = false,
                recentlyUnreachable = false,
            ),
        )
    }

    @Test
    fun `resolveResumePlayStrategy keeps pre-play sync for online streaming playback`() {
        assertEquals(
            ResumePlayStrategy.SYNC_BEFORE_PLAY,
            resolveResumePlayStrategy(
                isLocalPlayback = false,
                skipRemoteSync = false,
                hasActiveNetwork = true,
                recentlyUnreachable = false,
            ),
        )
        assertEquals(
            ResumePlayStrategy.SYNC_BEFORE_PLAY,
            resolveResumePlayStrategy(
                isLocalPlayback = false,
                skipRemoteSync = false,
                hasActiveNetwork = true,
                recentlyUnreachable = true,
            ),
        )
        assertEquals(
            ResumePlayStrategy.BLOCK_OFFLINE_UNAVAILABLE,
            resolveResumePlayStrategy(
                isLocalPlayback = false,
                skipRemoteSync = false,
                hasActiveNetwork = false,
                recentlyUnreachable = false,
            ),
        )
        assertEquals(
            ResumePlayStrategy.BLOCK_OFFLINE_UNAVAILABLE,
            resolveResumePlayStrategy(
                isLocalPlayback = false,
                skipRemoteSync = true,
                hasActiveNetwork = false,
                recentlyUnreachable = false,
            ),
        )
    }

    @Test
    fun `formatRemoteSyncToastMessage includes chapter title when present and formats clock time`() {
        assertEquals(
            "Synced to Chapter 32 · 5:20",
            formatRemoteSyncToastMessage(320.0, "Chapter 32"),
        )
        assertEquals(
            "Synced to Chapter 32 · 1:05:20",
            formatRemoteSyncToastMessage(3920.0, "  Chapter 32  "),
        )
        assertEquals(
            "Synced position to 5:20",
            formatRemoteSyncToastMessage(320.0, null),
        )
        assertEquals(
            "Synced position to 0:00",
            formatRemoteSyncToastMessage(-5.0, "   "),
        )
    }

    @Test
    fun `RESUME_PLAYBACK adopts newer cross-version server progress remapped onto stale local download`() {
        val localMp3Tracks = listOf(
            TrackDto(id = "mp3-1", bookId = "b-dw", filename = "Part 01.mp3", trackIndex = 0, durationSec = 653.58),
            TrackDto(id = "mp3-2", bookId = "b-dw", filename = "Part 02.mp3", trackIndex = 1, durationSec = 1214.56),
            TrackDto(id = "mp3-3", bookId = "b-dw", filename = "Part 03.mp3", trackIndex = 2, durationSec = 778.03),
        )
        val serverM4bProgress = ProgressDto(
            bookId = "b-dw",
            trackId = "m4b-1",
            positionSec = 2000.0,
            overallPositionSec = 2000.0,
            clientUpdatedAt = "2026-12-19T11:12:19.000Z",
            serverUpdatedAt = "2026-12-19T11:12:19.000Z",
        )
        val mapped = ChapterTimelineHelper.remapProgressToTracks(localMp3Tracks, serverM4bProgress)

        val decision = resolveRemoteProgressDecision(
            mode = RemoteProgressMode.RESUME_PLAYBACK,
            localTrackId = "mp3-1",
            localPositionSec = 2.89,
            localWasFinished = false,
            hasUnsyncedLocalChange = false,
            localUpdatedAtMs = parseIsoEpochMs("2026-12-19T00:46:48.543Z"),
            remoteProgress = mapped,
        )
        assertTrue(decision is RemoteProgressDecision.SeekTo)
        val seek = decision as RemoteProgressDecision.SeekTo
        assertEquals("mp3-3", seek.trackId)
        assertEquals(2000.0 - (653.58 + 1214.56), seek.positionSec, 0.05)
    }

    @Test
    fun `discardSession drops active listening session without building a flush payload`() {
        var now = 10_000L
        val mgr = ProgressSyncManager { now }

        mgr.onPlayStarted("book-1", 100.0)
        now += 30_000L
        assertNotNull(mgr.activeSession)

        mgr.discardSession()

        assertNull(mgr.activeSession)
        assertNull(mgr.buildFlushPayload(130.0, force = true, clearAfter = true))
    }
}
