package com.audiobookserver.app.data

import io.mockk.mockk
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ApiModelsSerializationTest {

    private fun apiClientJson() = ApiClient(
        serverConfigStore = mockk(relaxed = true),
        authTokenStore = mockk(relaxed = true),
        cookieSyncer = CookieSyncer { _, _, _ -> },
    ).json

    @Test
    fun `UpsertProgressRequest omits all 6 unset per-book audio override fields with ApiClient json`() {
        val json = apiClientJson()
        val req = UpsertProgressRequest(
            trackId = "track-1",
            positionSec = 42.5,
            overallPositionSec = 100.0,
            isFinished = false,
            updatedAt = "2026-12-25T00:00:00Z",
        )

        val encoded = json.encodeToString(req)
        val obj = json.parseToJsonElement(encoded).jsonObject

        assertEquals("\"track-1\"", obj["trackId"].toString())
        assertEquals("42.5", obj["positionSec"].toString())
        assertEquals("100.0", obj["overallPositionSec"].toString())
        assertEquals("false", obj["isFinished"].toString())
        assertEquals("\"2026-12-25T00:00:00Z\"", obj["updatedAt"].toString())

        val overrideKeys = listOf(
            "playbackRate",
            "volumeBoostDb",
            "autoNormalizeEnabled",
            "drcEnabled",
            "eqPreset",
            "eqBands",
        )
        for (key in overrideKeys) {
            assertFalse(
                "Unset per-book override key '$key' must be omitted so server overrides are not wiped: $encoded",
                obj.containsKey(key),
            )
        }
    }

    @Test
    fun `UpsertProgressRequest encodes per-book audio override fields when explicitly provided`() {
        val json = apiClientJson()
        val req = UpsertProgressRequest(
            trackId = "track-1",
            positionSec = 10.0,
            playbackRate = 1.5f,
            volumeBoostDb = 6,
            autoNormalizeEnabled = false,
            drcEnabled = true,
            eqPreset = "voice_boost",
            eqBands = listOf(0f, 1.5f, 2f, 1.5f, 0f),
            updatedAt = "2026-12-25T00:00:00Z",
        )

        val encoded = json.encodeToString(req)
        val obj = json.parseToJsonElement(encoded).jsonObject

        assertEquals("1.5", obj["playbackRate"].toString())
        assertEquals("6", obj["volumeBoostDb"].toString())
        assertEquals("false", obj["autoNormalizeEnabled"].toString())
        assertEquals("true", obj["drcEnabled"].toString())
        assertEquals("\"voice_boost\"", obj["eqPreset"].toString())
        assertEquals("[0.0,1.5,2.0,1.5,0.0]", obj["eqBands"].toString())
    }

    @Test
    fun `UpdatePlayerPreferencesRequest preserves explicit nulls for tone loudness Auto resets`() {
        val json = apiClientJson()
        val req = UpdatePlayerPreferencesRequest(
            sleepTimerResetToneLoudness = null,
            sleepTimerWarningToneLoudness = null,
            headsetRewindToneLoudness = null,
        )

        val encoded = json.encodeToString(req)
        val obj = json.parseToJsonElement(encoded).jsonObject

        assertTrue(obj.containsKey("sleepTimerResetToneLoudness"))
        assertEquals(JsonNull, obj["sleepTimerResetToneLoudness"])
        assertTrue(obj.containsKey("sleepTimerWarningToneLoudness"))
        assertEquals(JsonNull, obj["sleepTimerWarningToneLoudness"])
        assertTrue(obj.containsKey("headsetRewindToneLoudness"))
        assertEquals(JsonNull, obj["headsetRewindToneLoudness"])
    }
}
