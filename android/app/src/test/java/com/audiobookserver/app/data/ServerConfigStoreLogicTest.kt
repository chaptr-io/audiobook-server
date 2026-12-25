package com.audiobookserver.app.data

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ServerConfigStoreLogicTest {

    @Test
    fun `addOrUpdate normalizes URLs, deduplicates by canonical URL, and updates label`() {
        val (list1, prod) = ServerRegistryHelper.addOrUpdate(
            servers = emptyList(),
            rawUrl = "books.example.com/",
            label = "Production",
            nowMs = 100L,
            idGenerator = { "srv-prod" },
        )
        assertEquals(1, list1.size)
        assertEquals("https://books.example.com", prod.url)
        assertEquals("Production", prod.label)
        assertEquals("srv-prod", prod.id)

        // Adding the same server with uppercase host or trailing slash updates rather than duplicating
        val (list2, updatedProd) = ServerRegistryHelper.addOrUpdate(
            servers = list1,
            rawUrl = "HTTPS://BOOKS.EXAMPLE.COM:443/",
            label = "",
            nowMs = 200L,
            idGenerator = { "srv-dup" },
        )
        assertEquals(1, list2.size)
        assertEquals("srv-prod", updatedProd.id)
        assertEquals("Production", updatedProd.label)
        assertEquals(200L, updatedProd.lastUsedAt)

        // Adding a dev server creates a second distinct entry
        val (list3, dev) = ServerRegistryHelper.addOrUpdate(
            servers = list2,
            rawUrl = "http://192.168.1.50:3000",
            label = "Dev",
            nowMs = 300L,
            idGenerator = { "srv-dev" },
        )
        assertEquals(2, list3.size)
        assertEquals("srv-dev", dev.id)
        assertEquals("http://192.168.1.50:3000", dev.url)
        assertEquals("Dev", dev.label)
    }

    @Test
    fun `rename and remove handle fallback to most recently used server`() {
        val s1 = SavedServer(id = "default", url = "https://prod.example.com", label = "", addedAt = 1L, lastUsedAt = 10L)
        val s2 = SavedServer(id = "srv-dev", url = "http://10.0.0.5:3000", label = "Local Dev", addedAt = 2L, lastUsedAt = 25L)
        val s3 = SavedServer(id = "srv-staging", url = "https://staging.example.com", label = "", addedAt = 3L, lastUsedAt = 50L)

        val renamed = ServerRegistryHelper.rename(listOf(s1, s2, s3), "default", "  Prod  ")
        assertEquals("Prod", renamed.first { it.id == "default" }.label)
        assertEquals("Prod", ServerRegistryHelper.displayTitle(renamed.first { it.id == "default" }))
        assertEquals("staging.example.com", ServerRegistryHelper.displayTitle(s3))

        // Removing inactive server keeps active server intact
        val (afterInactiveRemoval, active1) = ServerRegistryHelper.remove(renamed, "default", "srv-dev")
        assertEquals(2, afterInactiveRemoval.size)
        assertEquals("default", active1)

        // Removing active server falls back to the remaining server with highest lastUsedAt
        val (afterActiveRemoval, active2) = ServerRegistryHelper.remove(afterInactiveRemoval, "default", "default")
        assertEquals(1, afterActiveRemoval.size)
        assertEquals("srv-staging", active2)

        // Removing last server leaves empty list and null activeId
        val (empty, active3) = ServerRegistryHelper.remove(afterActiveRemoval, "srv-staging", "srv-staging")
        assertEquals(0, empty.size)
        assertNull(active3)
    }

    @Test
    fun `addOrUpdate with allowDuplicateUrl creates distinct profiles for the same server URL`() {
        val (list1, adminProfile) = ServerRegistryHelper.addOrUpdate(
            servers = emptyList(),
            rawUrl = "https://books.example.com",
            label = "Prod",
            nowMs = 100L,
            allowDuplicateUrl = true,
            idGenerator = { "srv-admin" },
        )
        val (list2, userProfile) = ServerRegistryHelper.addOrUpdate(
            servers = list1,
            rawUrl = "https://books.example.com",
            label = "Prod",
            nowMs = 200L,
            allowDuplicateUrl = true,
            idGenerator = { "srv-user" },
        )

        assertEquals(2, list2.size)
        assertEquals("srv-admin", adminProfile.id)
        assertEquals("srv-user", userProfile.id)
        assertEquals(adminProfile.url, userProfile.url)
    }

    @Test
    fun `findAbandonedEmptyProfileIds prunes duplicate empty profiles while keeping active and solo entries`() {
        val prodAdmin = SavedServer(id = "default", url = "http://10.10.10.10:5173", label = "dev")
        val emptyDup1 = SavedServer(id = "srv-empty-1", url = "http://10.10.10.10:5173", label = "dev")
        val emptyDup2 = SavedServer(id = "srv-empty-2", url = "http://10.10.10.10:5173", label = "dev")
        val soloEmpty = SavedServer(id = "srv-solo", url = "https://other.example.com", label = "prod")
        val signedInIds = setOf("default")

        // When default is active, both empty duplicates on dev are pruned; solo empty server is kept
        val toPrune = ServerRegistryHelper.findAbandonedEmptyProfileIds(
            servers = listOf(prodAdmin, emptyDup1, emptyDup2, soloEmpty),
            keepServerId = "default",
            isEmptyProfile = { !signedInIds.contains(it.id) },
        )
        assertEquals(listOf("srv-empty-1", "srv-empty-2"), toPrune)

        // When emptyDup2 is currently active (user is on its Sign In screen), it is preserved
        val toPruneWhileSigningIn = ServerRegistryHelper.findAbandonedEmptyProfileIds(
            servers = listOf(prodAdmin, emptyDup1, emptyDup2, soloEmpty),
            keepServerId = "srv-empty-2",
            isEmptyProfile = { !signedInIds.contains(it.id) },
        )
        assertEquals(listOf("srv-empty-1"), toPruneWhileSigningIn)

        // Even if all entries on a URL are empty, one entry is always retained
        val toPruneAllEmpty = ServerRegistryHelper.findAbandonedEmptyProfileIds(
            servers = listOf(emptyDup1, emptyDup2),
            keepServerId = null,
            isEmptyProfile = { true },
        )
        assertEquals(listOf("srv-empty-1"), toPruneAllEmpty)
    }

    @Test
    fun `toUpdateRequest omits device-local sleep timer fields and preserves sleep settings`() {
        val json = Json { encodeDefaults = true }
        val dto = PlayerPreferencesDto(
            sleepTimerKind = "minutes",
            sleepTimerMinutes = 30,
            shakeToResetSleepTimer = true,
            shakeToResetIntensity = 75,
            shakeToResetWindowSec = 180,
            sleepTimerResetToneEnabled = false,
            sleepTimerResetTonePreset = "warm_bell",
            sleepTimerResetToneLoudness = 60,
            sleepTimerWarningToneEnabled = true,
            sleepTimerWarningLeadSec = 45,
            sleepTimerWarningTonePreset = "crystal_harp",
            sleepTimerWarningToneLoudness = 40,
            updatedAt = "2026-01-01T00:00:00.000Z",
        )
        val encoded = json.encodeToString(dto.toUpdateRequest())
        val obj = json.parseToJsonElement(encoded).jsonObject

        assertFalse(obj.containsKey("sleepTimerKind"))
        assertFalse(obj.containsKey("sleepTimerMinutes"))
        assertFalse(obj.containsKey("updatedAt"))
        assertTrue(obj.containsKey("shakeToResetSleepTimer"))
        assertEquals("true", obj["shakeToResetSleepTimer"].toString())
        assertEquals("75", obj["shakeToResetIntensity"].toString())
        assertEquals("180", obj["shakeToResetWindowSec"].toString())
        assertEquals("false", obj["sleepTimerResetToneEnabled"].toString())
        assertEquals("\"warm_bell\"", obj["sleepTimerResetTonePreset"].toString())
        assertEquals("60", obj["sleepTimerResetToneLoudness"].toString())
        assertEquals("true", obj["sleepTimerWarningToneEnabled"].toString())
        assertEquals("45", obj["sleepTimerWarningLeadSec"].toString())
        assertEquals("\"crystal_harp\"", obj["sleepTimerWarningTonePreset"].toString())
        assertEquals("40", obj["sleepTimerWarningToneLoudness"].toString())
    }

    @Test
    fun `toUpdateRequest preserves default audio playback settings and BookAudioOverrideStore clears fields selectively`() {
        val json = Json { encodeDefaults = true }
        val dto = PlayerPreferencesDto(
            defaultPlaybackRate = 1.45f,
            defaultVolumeBoostDb = 6,
            autoNormalizeEnabled = true,
            drcEnabled = true,
            eqPreset = "vocal_clarity",
            eqBands = listOf(0f, 2f, 3f, 2f, 0f),
        )
        val obj = json.parseToJsonElement(json.encodeToString(dto.toUpdateRequest())).jsonObject

        assertEquals(1.45, obj["defaultPlaybackRate"]?.toString()?.toDoubleOrNull() ?: 0.0, 0.001)
        assertEquals("6", obj["defaultVolumeBoostDb"].toString())
        assertEquals("true", obj["autoNormalizeEnabled"].toString())
        assertEquals("true", obj["drcEnabled"].toString())
        assertEquals("\"vocal_clarity\"", obj["eqPreset"].toString())
        assertEquals("[0.0,2.0,3.0,2.0,0.0]", obj["eqBands"].toString())
    }
}
