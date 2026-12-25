package com.audiobookserver.app.data

import io.mockk.mockk
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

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
            eqPreset = "vocal_clarity",
            eqBands = listOf(0f, 1.5f, 2f, 1.5f, 0f),
            updatedAt = "2026-12-25T00:00:00Z",
        )

        val encoded = json.encodeToString(req)
        val obj = json.parseToJsonElement(encoded).jsonObject

        assertEquals("1.5", obj["playbackRate"].toString())
        assertEquals("6", obj["volumeBoostDb"].toString())
        assertEquals("false", obj["autoNormalizeEnabled"].toString())
        assertEquals("true", obj["drcEnabled"].toString())
        assertEquals("\"vocal_clarity\"", obj["eqPreset"].toString())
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

    @Test
    fun `SsoExchangeRequest omits null codeVerifier and deviceName so server Zod optional passes`() {
        val json = apiClientJson()
        val legacyReq = SsoExchangeRequest(ticket = "tkt-1", setCookies = false, codeVerifier = null)
        val legacyObj = json.parseToJsonElement(json.encodeToString(legacyReq)).jsonObject
        assertEquals("\"tkt-1\"", legacyObj["ticket"].toString())
        assertEquals("false", legacyObj["setCookies"].toString())
        assertFalse("null codeVerifier must be omitted", legacyObj.containsKey("codeVerifier"))
        assertFalse("null deviceName must be omitted", legacyObj.containsKey("deviceName"))

        val pkceReq = SsoExchangeRequest(
            ticket = "tkt-2",
            deviceName = "Pixel",
            setCookies = false,
            codeVerifier = "a".repeat(64),
        )
        val pkceObj = json.parseToJsonElement(json.encodeToString(pkceReq)).jsonObject
        assertEquals("\"Pixel\"", pkceObj["deviceName"].toString())
        assertEquals("\"${"a".repeat(64)}\"", pkceObj["codeVerifier"].toString())
    }

    @Test
    fun `all inbound Android API DTOs deserialize real server-emitted contract-golden json`() {
        val candidates = listOf(
            File("../server/tests/fixtures/contract-golden.json"),
            File("../../server/tests/fixtures/contract-golden.json"),
            File("/app/server/tests/fixtures/contract-golden.json"),
        )
        val goldenFile = candidates.firstOrNull { it.isFile }
        assertNotNull(
            "contract-golden.json not found in ${candidates.map { it.absolutePath }}",
            goldenFile,
        )

        val json = apiClientJson()
        val root = json.parseToJsonElement(goldenFile!!.readText()).jsonObject

        val auth = json.decodeFromJsonElement<AuthTokensResponse>(root.getValue("authTokensResponse"))
        assertEquals("contractadmin", auth.user.username)
        assertTrue(auth.accessToken.isNotBlank())
        assertTrue(auth.refreshToken.isNotBlank())

        val booksPage = json.decodeFromJsonElement<BooksPageResponse>(root.getValue("booksPageResponse"))
        assertEquals(2, booksPage.items.size)
        val firstSummary = booksPage.items.first { it.title == "The First Book" }
        assertEquals("vocal_clarity", firstSummary.progress?.eqPreset)
        assertEquals(1.5f, firstSummary.progress?.playbackRate)
        assertEquals(6, firstSummary.progress?.volumeBoostDb)

        val detail = json.decodeFromJsonElement<BookDetailDto>(root.getValue("bookDetail"))
        assertEquals("The First Book", detail.title)
        assertEquals(2, detail.tracks.size)
        assertNotNull(detail.activeVersionId)
        assertTrue(detail.versions.isNotEmpty())
        assertEquals(-18.4, detail.loudness?.integratedLufs ?: 0.0, 0.01)
        assertEquals(5.5, detail.loudness?.lra ?: 0.0, 0.01)
        assertEquals("vocal_clarity", detail.progress?.eqPreset)
        assertEquals(listOf(0f, 1.5f, 2.5f, 1.5f, 0f), detail.progress?.eqBands)

        val upsert = json.decodeFromJsonElement<UpsertProgressResponse>(root.getValue("upsertProgressResponse"))
        assertTrue(upsert.applied)
        assertEquals("vocal_clarity", upsert.progress.eqPreset)

        val bm = json.decodeFromJsonElement<BookmarkResponse>(root.getValue("bookmarkResponse"))
        assertEquals("Key Quote", bm.bookmark.title)
        val bmList = json.decodeFromJsonElement<BookmarksListResponse>(root.getValue("bookmarksListResponse"))
        assertEquals(1, bmList.items.size)

        val hist = json.decodeFromJsonElement<CreatePlaybackHistoryResponse>(
            root.getValue("createPlaybackHistoryResponse"),
        )
        assertEquals("pause_keyboard", hist.entry.reason)
        val histList = json.decodeFromJsonElement<PlaybackHistoryListResponse>(
            root.getValue("playbackHistoryListResponse"),
        )
        assertEquals(1, histList.items.size)

        val act = json.decodeFromJsonElement<PlaybackActivityEventResponse>(
            root.getValue("playbackActivityEventResponse"),
        )
        assertTrue(act.recorded)

        val prefs = json.decodeFromJsonElement<PlayerPreferencesDto>(root.getValue("playerPreferences"))
        assertEquals("vocal_clarity", prefs.eqPreset)
        assertEquals(1.25f, prefs.defaultPlaybackRate)
        assertEquals(3, prefs.defaultVolumeBoostDb)

        val libs = json.decodeFromJsonElement<LibrariesResponse>(root.getValue("librariesResponse"))
        assertTrue(libs.items.isNotEmpty())

        val seriesList = json.decodeFromJsonElement<SeriesListResponse>(root.getValue("seriesListResponse"))
        assertTrue(seriesList.items.any { it.name == "Storm Series" })
        val seriesDetail = json.decodeFromJsonElement<SeriesDetailDto>(root.getValue("seriesDetail"))
        assertEquals("Storm Series", seriesDetail.name)
        assertEquals(2, seriesDetail.books.size)

        val authorsList = json.decodeFromJsonElement<AuthorsListResponse>(root.getValue("authorsListResponse"))
        assertTrue(authorsList.items.any { it.name == "Brandon Contract" })
        val authorDetail = json.decodeFromJsonElement<AuthorDetailDto>(root.getValue("authorDetail"))
        assertEquals("Brandon Contract", authorDetail.name)

        val next = json.decodeFromJsonElement<NextInSeriesResponse>(root.getValue("nextInSeriesResponse"))
        assertEquals("The Second Book", next.book?.title)
    }
}
