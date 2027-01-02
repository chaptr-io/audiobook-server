package com.audiobookserver.app.data

import io.mockk.mockk
import java.io.IOException
import kotlinx.coroutines.test.runTest
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class ApiClientTest {

    private class FakeTokenStorage(
        override var accessToken: String? = "old-access",
        override var refreshToken: String? = "old-refresh",
        override var sessionId: String? = "sess-1",
        override var username: String? = "alice",
    ) : TokenStorage {
        var savedCount = 0
        var cleared = false
        var lastSavedServerId: String? = null
        var onSave: (() -> Unit)? = null

        override fun saveTokens(
            accessToken: String,
            refreshToken: String,
            sessionId: String?,
            username: String?,
            role: String?,
            serverId: String?,
        ) {
            onSave?.invoke()
            this.accessToken = accessToken
            this.refreshToken = refreshToken
            this.sessionId = sessionId
            this.username = username
            savedCount += 1
            lastSavedServerId = serverId
        }

        override fun clear() {
            accessToken = null
            refreshToken = null
            sessionId = null
            username = null
            cleared = true
        }
    }

    private class NoopCookieSyncer : CookieSyncer {
        var syncCount = 0
        override fun syncCookies(serverUrl: String, accessToken: String, refreshToken: String) {
            syncCount += 1
        }
    }

    private fun jsonResponse(request: okhttp3.Request, code: Int, body: String): Response = Response.Builder()
        .request(request)
        .protocol(Protocol.HTTP_1_1)
        .code(code)
        .message("HTTP $code")
        .body(body.toResponseBody("application/json".toMediaType()))
        .build()

    private fun buildClient(
        tokens: FakeTokenStorage,
        cookieSyncer: NoopCookieSyncer = NoopCookieSyncer(),
        interceptor: Interceptor,
    ): ApiClient {
        val okHttp = OkHttpClient.Builder()
            .addInterceptor(interceptor)
            .build()
        return ApiClient(
            serverConfigStore = mockk(relaxed = true),
            authTokenStore = tokens,
            cookieSyncer = cookieSyncer,
            httpClient = okHttp,
            overrideBaseUrl = "https://example.test",
        )
    }

    @Test
    fun `missing access token throws AuthExpiredException`() = runTest {
        val tokens = FakeTokenStorage(accessToken = null)
        val client = buildClient(tokens) { chain ->
            fail("Should not perform HTTP call when access token is missing")
            jsonResponse(chain.request(), 200, "{}")
        }

        try {
            client.listLibraries()
            fail("Expected AuthExpiredException")
        } catch (_: AuthExpiredException) {
            // expected
        }
    }

    @Test
    fun `401 followed by unauthorized token refresh throws AuthExpiredException`() = runTest {
        val tokens = FakeTokenStorage()
        val client = buildClient(tokens) { chain ->
            val req = chain.request()
            if (req.url.encodedPath == "/api/auth/refresh") {
                jsonResponse(req, 401, """{"error":"expired"}""")
            } else {
                jsonResponse(req, 401, """{"error":"unauthorized"}""")
            }
        }

        try {
            client.listLibraries()
            fail("Expected AuthExpiredException")
        } catch (_: AuthExpiredException) {
            // expected
        }
        assertFalse(tokens.cleared)
    }

    @Test
    fun `401 followed by transient refresh error throws plain IOException not AuthExpiredException`() = runTest {
        val tokens = FakeTokenStorage()
        val client = buildClient(tokens) { chain ->
            val req = chain.request()
            if (req.url.encodedPath == "/api/auth/refresh") {
                jsonResponse(req, 503, """{"error":"temporarily unavailable"}""")
            } else {
                jsonResponse(req, 401, """{"error":"unauthorized"}""")
            }
        }

        try {
            client.listLibraries()
            fail("Expected IOException")
        } catch (e: IOException) {
            assertFalse("Transient refresh failure must not throw AuthExpiredException", e is AuthExpiredException)
        }
        assertFalse(tokens.cleared)
    }

    @Test
    fun `401 followed by successful refresh and 403 retry throws ApiHttpException instead of AuthExpiredException`() = runTest {
        val tokens = FakeTokenStorage()
        var libraryCalls = 0
        val client = buildClient(tokens) { chain ->
            val req = chain.request()
            when (req.url.encodedPath) {
                "/api/auth/refresh" -> jsonResponse(
                    req,
                    200,
                    """{"accessToken":"new-access","refreshToken":"new-refresh","sessionId":"sess-2","user":{"id":"u1","username":"alice","role":"user","createdAt":"2026-01-01T00:00:00Z"}}""",
                )

                else -> {
                    libraryCalls += 1
                    if (libraryCalls == 1) {
                        jsonResponse(req, 401, """{"error":"unauthorized"}""")
                    } else {
                        jsonResponse(req, 403, """{"error":"forbidden"}""")
                    }
                }
            }
        }

        try {
            client.listLibraries()
            fail("Expected ApiHttpException(403) on 403 after refresh")
        } catch (err: ApiHttpException) {
            assertEquals(403, err.statusCode)
        } catch (err: AuthExpiredException) {
            fail("Must not misclassify 403-after-refresh as AuthExpiredException: ${err.message}")
        }
        assertEquals(2, libraryCalls)
        assertEquals("new-access", tokens.accessToken)
    }

    @Test
    fun `401 followed by successful refresh retries with new token and succeeds`() = runTest {
        val tokens = FakeTokenStorage()
        val cookieSyncer = NoopCookieSyncer()
        val authHeaders = mutableListOf<String?>()

        val client = buildClient(tokens, cookieSyncer) { chain ->
            val req = chain.request()
            when (req.url.encodedPath) {
                "/api/auth/refresh" -> jsonResponse(
                    req,
                    200,
                    """{"accessToken":"fresh-access","refreshToken":"fresh-refresh","sessionId":"sess-2","user":{"id":"u1","username":"alice","role":"user","createdAt":"2026-01-01T00:00:00Z"}}""",
                )

                else -> {
                    authHeaders.add(req.header("Authorization"))
                    if (authHeaders.size == 1) {
                        jsonResponse(req, 401, """{"error":"expired"}""")
                    } else {
                        jsonResponse(req, 200, """{"items":[]}""")
                    }
                }
            }
        }

        val libraries = client.listLibraries()
        assertEquals(0, libraries.size)
        assertEquals(listOf("Bearer old-access", "Bearer fresh-access"), authHeaders)
        assertEquals(1, tokens.savedCount)
        assertEquals(1, cookieSyncer.syncCount)
    }

    @Test
    fun `fetchHtmlDocumentDetailed and fetchAssetBytes omit Cookie on cross-origin URLs and do not follow redirects`() = runTest {
        val tokens = FakeTokenStorage()
        val seenRequests = mutableListOf<Pair<String, String?>>()
        val client = buildClient(tokens) { chain ->
            val req = chain.request()
            seenRequests.add(req.url.toString() to req.header("Cookie"))
            when {
                req.url.encodedPath == "/redirect" -> Response.Builder()
                    .request(req)
                    .protocol(Protocol.HTTP_1_1)
                    .code(302)
                    .message("Found")
                    .header("Location", "https://evil.test/steal")
                    .body("".toResponseBody("text/plain".toMediaType()))
                    .build()

                else -> Response.Builder()
                    .request(req)
                    .protocol(Protocol.HTTP_1_1)
                    .code(200)
                    .message("OK")
                    .header("Content-Type", "text/html")
                    .body("<!doctype html><html></html>".toResponseBody("text/html".toMediaType()))
                    .build()
            }
        }

        // Cross-origin fetch must not send Cookie
        client.fetchHtmlDocumentDetailed("https://other.test/", cookieHeader = "access_token=secret")
        client.fetchAssetBytes("https://other.test/app.js", cookieHeader = "access_token=secret")
        // Same-origin redirect must not be followed to https://evil.test/steal
        val redirected = client.fetchHtmlDocumentDetailed("https://example.test/redirect", cookieHeader = "access_token=secret")

        assertEquals(null, (redirected as? HtmlFetchResult.Ok)?.bytes)
        assertEquals(
            HtmlFetchResult.Redirect(location = "https://evil.test/steal", upgradedServerUrl = null),
            redirected,
        )
        assertEquals(3, seenRequests.size)
        assertEquals(null, seenRequests[0].second)
        assertEquals(null, seenRequests[1].second)
        assertEquals("https://example.test/redirect", seenRequests[2].first)
        assertEquals("access_token=secret", seenRequests[2].second)
    }

    @Test
    fun `SsoPkceHelper generates valid S256 PKCE pairs and validates pending SSO window`() {
        val verifier = SsoPkceHelper.generateVerifier()
        val challenge = SsoPkceHelper.computeS256Challenge(verifier)
        assertTrue(verifier.length in 43..128)
        assertTrue(challenge.length in 43..128)
        assertFalse(verifier == challenge)
        assertEquals(challenge, SsoPkceHelper.computeS256Challenge(verifier))

        val now = 1_000_000L
        assertTrue(SsoPkceHelper.isPendingSsoValid(verifier, now - 5_000L, now))
        assertFalse(SsoPkceHelper.isPendingSsoValid(null, now - 5_000L, now))
        assertFalse(SsoPkceHelper.isPendingSsoValid(verifier, 0L, now))
        assertFalse(
            SsoPkceHelper.isPendingSsoValid(
                verifier,
                now - SsoPkceHelper.MAX_PENDING_SSO_AGE_MS - 1L,
                now,
            )
        )
    }

    private fun createInMemoryServerConfig(vararg servers: SavedServer, activeId: String): ServerConfigStore {
        val backing = mutableMapOf<String, String>()
        val editor = mockk<android.content.SharedPreferences.Editor>(relaxed = true)
        io.mockk.every { editor.putString(any(), any()) } answers {
            backing[firstArg()] = secondArg()
            editor
        }
        io.mockk.every { editor.remove(any()) } answers {
            backing.remove(firstArg())
            editor
        }
        val prefs = mockk<android.content.SharedPreferences>(relaxed = true)
        io.mockk.every { prefs.getString(any(), any()) } answers { backing[firstArg()] ?: secondArg() }
        io.mockk.every { prefs.edit() } returns editor
        val ctx = mockk<android.content.Context>(relaxed = true)
        io.mockk.every { ctx.applicationContext } returns ctx
        io.mockk.every { ctx.getSharedPreferences(any(), any()) } returns prefs

        val json = kotlinx.serialization.json.Json { encodeDefaults = true }
        backing["saved_servers"] = json.encodeToString(
            kotlinx.serialization.builtins.ListSerializer(SavedServer.serializer()),
            servers.toList(),
        )
        backing["active_server_id"] = activeId
        return ServerConfigStore(ctx)
    }

    @Test
    fun `exchangeSsoTicket aborts token save and cookie sync when active server switches mid-flight`() = runTest {
        val serverConfig = createInMemoryServerConfig(
            SavedServer(id = "srv-a", url = "https://a.example.com"),
            SavedServer(id = "srv-b", url = "https://b.example.com"),
            activeId = "srv-a",
        )
        val tokens = FakeTokenStorage(accessToken = null, refreshToken = null, sessionId = null, username = null)
        val cookieSyncer = NoopCookieSyncer()
        val okHttp = OkHttpClient.Builder()
            .addInterceptor { chain ->
                serverConfig.setActiveServer("srv-b")
                jsonResponse(
                    chain.request(),
                    200,
                    """{"accessToken":"sso-acc","refreshToken":"sso-ref","sessionId":"sess-sso","user":{"id":"u1","username":"alice","role":"user","createdAt":"2026-01-01T00:00:00Z"}}""",
                )
            }
            .build()

        val client = ApiClient(
            serverConfigStore = serverConfig,
            authTokenStore = tokens,
            cookieSyncer = cookieSyncer,
            httpClient = okHttp,
        )

        val result = client.exchangeSsoTicket(ticket = "t1", deviceName = "Pixel", codeVerifier = "v1")

        assertTrue(result.isFailure)
        assertEquals(0, tokens.savedCount)
        assertEquals(0, cookieSyncer.syncCount)
        assertEquals(null, tokens.accessToken)
    }

    @Test
    fun `exchangeSsoTicket triggers cross-user wipe before saving tokens when username changes`() = runTest {
        val serverConfig = createInMemoryServerConfig(
            SavedServer(id = "srv-a", url = "https://a.example.com"),
            activeId = "srv-a",
        )
        serverConfig.setLastSignedInUsername("srv-a", "alice")

        val events = mutableListOf<String>()
        val tokens = FakeTokenStorage(accessToken = null, refreshToken = null, sessionId = null, username = null).apply {
            onSave = { events.add("saveTokens") }
        }
        val cookieSyncer = NoopCookieSyncer()
        val okHttp = OkHttpClient.Builder()
            .addInterceptor { chain ->
                jsonResponse(
                    chain.request(),
                    200,
                    """{"accessToken":"bob-acc","refreshToken":"bob-ref","sessionId":"sess-bob","user":{"id":"u2","username":"bob","role":"user","createdAt":"2026-01-01T00:00:00Z"}}""",
                )
            }
            .build()

        val client = ApiClient(
            serverConfigStore = serverConfig,
            authTokenStore = tokens,
            cookieSyncer = cookieSyncer,
            httpClient = okHttp,
            onBeforeCrossUserTokenSave = { serverId -> events.add("wipe:$serverId") },
        )

        val result = client.exchangeSsoTicket(ticket = "t-bob", deviceName = "Pixel", codeVerifier = "v1")

        assertTrue(result.isSuccess)
        assertEquals(listOf("wipe:srv-a", "saveTokens"), events)
        assertEquals("srv-a", tokens.lastSavedServerId)
        assertEquals("bob", serverConfig.getLastSignedInUsername("srv-a"))

        // Re-signing in as the same user (bob) must NOT trigger another cross-user wipe
        events.clear()
        val sameUserResult = client.exchangeSsoTicket(ticket = "t-bob-2", deviceName = "Pixel", codeVerifier = "v2")
        assertTrue(sameUserResult.isSuccess)
        assertEquals(listOf("saveTokens"), events)
    }

    @Test
    fun `path segments are percent-encoded to prevent path traversal and query injection (F-06)`() = runTest {
        val capturedPaths = mutableListOf<String>()
        val tokens = FakeTokenStorage()
        val client = buildClient(tokens) { chain ->
            val req = chain.request()
            capturedPaths.add(req.url.encodedPath)
            val body = when {
                req.url.encodedPath.contains("/tracks/") -> "ok"
                req.url.encodedPath.contains("/bookmarks/") -> """{"bookmark":{"id":"bm-1","bookId":"b1","positionSec":0,"title":"t","createdAt":"2026-01-01T00:00:00Z"}}"""
                req.url.encodedPath.startsWith("/api/series/") -> """{"id":"s1","name":"S","books":[]}"""
                req.url.encodedPath.startsWith("/api/authors/") -> """{"id":"a1","name":"A","books":[]}"""
                else -> """{"id":"b1","libraryId":"l1","title":"Book"}"""
            }
            jsonResponse(req, 200, body)
        }

        client.getBook("../admin/users?x=1#y")
        client.getSeries("a/b")
        client.getAuthor("a b")
        client.updateBookmark("b/1", "bm/2", "t")
        val tmp = java.io.File.createTempFile("track-enc-test", ".mp3")
        try {
            client.downloadTrackToFile("t/1?foo=bar", tmp) { _, _ -> }
        } finally {
            tmp.delete()
        }

        assertEquals(
            listOf(
                "/api/books/..%2Fadmin%2Fusers%3Fx%3D1%23y",
                "/api/series/a%2Fb",
                "/api/authors/a%20b",
                "/api/books/b%2F1/bookmarks/bm%2F2",
                "/api/tracks/t%2F1%3Ffoo%3Dbar/download",
            ),
            capturedPaths,
        )
    }
}
