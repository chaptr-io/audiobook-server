package com.audiobookserver.app.data

import com.audiobookserver.app.ui.NativeServerAccountDto
import com.audiobookserver.app.ui.ReloadDiagnosticDto
import kotlinx.serialization.encodeToString
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AppJsonTest {

    @Test
    fun `AppJson ignores unknown keys when decoding bridge payloads`() {
        val decoded = AppJson.instance.decodeFromString<NativeServerAccountDto>(
            """{"id":"u1","username":"alice","isActive":true,"extraField":123}""",
        )
        assertEquals("u1", decoded.id)
        assertEquals("alice", decoded.username)
        assertTrue(decoded.isActive)
    }

    @Test
    fun `AppJson encodes default values`() {
        val encoded = AppJson.instance.encodeToString(
            ReloadDiagnosticDto(cause = "network_recovery", timestampMs = 1000L),
        )
        assertTrue(encoded.contains("\"source\":\"android\""))
    }

    @Test
    fun `TrackDto toDownloadDigest preserves format metadata for web update modal`() {
        val track = TrackDto(
            id = "t1",
            bookId = "b1",
            filename = "chapter-01.mp3",
            title = "Chapter 1",
            trackIndex = 0,
            durationSec = 120.5,
            sizeBytes = 1024L,
            mimeType = "audio/mpeg",
            codec = "mp3",
            fingerprint = "fp-1",
        )
        val digest = track.toDownloadDigest()
        assertEquals("chapter-01.mp3", digest.filename)
        assertEquals("Chapter 1", digest.title)
        assertEquals("mp3", digest.codec)
        assertEquals("audio/mpeg", digest.mimeType)

        val encoded = AppJson.instance.encodeToString(digest)
        assertTrue(encoded.contains("\"filename\":\"chapter-01.mp3\""))
        assertTrue(encoded.contains("\"codec\":\"mp3\""))
        assertTrue(encoded.contains("\"mimeType\":\"audio/mpeg\""))
    }
}
