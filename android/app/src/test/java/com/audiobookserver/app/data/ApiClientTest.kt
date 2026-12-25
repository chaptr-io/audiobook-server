package com.audiobookserver.app.data

import io.mockk.mockk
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
import java.io.IOException

class ApiClientTest {

    private class FakeTokenStorage(
        override var accessToken: String? = "old-access",
        override var refreshToken: String? = "old-refresh",
        override var sessionId: String? = "sess-1",
        override var username: String? = "alice",
    ) : TokenStorage {
        var savedCount = 0
        var cleared = false

        override fun saveTokens(
            accessToken: String,
            refreshToken: String,
            sessionId: String?,
            username: String?,
            role: String?,
        ) {
            this.accessToken = accessToken
            this.refreshToken = refreshToken
            this.sessionId = sessionId
            this.username = username
            savedCount += 1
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

    private fun jsonResponse(request: okhttp3.Request, code: Int, body: String): Response =
        Response.Builder()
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
    fun `fetchHtmlDocument and fetchAssetBytes omit Cookie on cross-origin URLs and do not follow redirects`() = runTest {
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
        client.fetchHtmlDocument("https://other.test/", cookieHeader = "access_token=secret")
        client.fetchAssetBytes("https://other.test/app.js", cookieHeader = "access_token=secret")
        // Same-origin redirect must not be followed to https://evil.test/steal
        val redirected = client.fetchHtmlDocument("https://example.test/redirect", cookieHeader = "access_token=secret")

        assertEquals(null, redirected)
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
}
