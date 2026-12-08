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
}
