package com.audiobookserver.app.data

import android.content.Context
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.test.runTest
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger

class ApiClientRefreshTest {

    private class MemoryTokenStorage : TokenStorage {
        override var accessToken: String? = "old-access"
        override var refreshToken: String? = "old-refresh"
        override var sessionId: String? = "sess-1"
        override var username: String? = "alice"
        var role: String? = null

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
            if (role != null) this.role = role
        }

        override fun clear() {
            accessToken = null
            refreshToken = null
        }
    }

    @Test
    fun `concurrent refreshTokens calls coalesce to a single network refresh and sync cookies`() = runTest {
        val prefs = mockk<android.content.SharedPreferences>(relaxed = true)
        every { prefs.getString("saved_servers", null) } returns """[{"id":"default","url":"https://books.example.com"}]"""
        every { prefs.getString("active_server_id", null) } returns "default"
        val ctx = mockk<Context>(relaxed = true)
        every { ctx.getSharedPreferences(any(), any()) } returns prefs

        val serverConfig = ServerConfigStore(ctx)
        val tokenStore = MemoryTokenStorage()
        val refreshCalls = AtomicInteger(0)
        val cookieSyncCalls = AtomicInteger(0)

        val client = OkHttpClient.Builder()
            .addInterceptor { chain ->
                val count = refreshCalls.incrementAndGet()
                Thread.sleep(50)
                val body = """
                    {
                      "accessToken": "new-access-$count",
                      "refreshToken": "new-refresh-$count",
                      "expiresIn": 900,
                      "sessionId": "sess-1",
                      "user": { "id": "u1", "username": "alice", "role": "admin", "createdAt": "2026-01-01T00:00:00Z" }
                    }
                """.trimIndent()
                Response.Builder()
                    .request(chain.request())
                    .protocol(Protocol.HTTP_1_1)
                    .code(200)
                    .message("OK")
                    .body(body.toResponseBody("application/json".toMediaType()))
                    .build()
            }
            .build()

        val apiClient = ApiClient(
            serverConfigStore = serverConfig,
            authTokenStore = tokenStore,
            cookieSyncer = CookieSyncer { _, access, refresh ->
                cookieSyncCalls.incrementAndGet()
                assertEquals("new-access-1", access)
                assertEquals("new-refresh-1", refresh)
            },
            httpClient = client,
        )

        val results = listOf(
            async { apiClient.refreshTokens() },
            async { apiClient.refreshTokens() },
            async { apiClient.refreshTokens() },
        ).awaitAll()

        assertTrue(results.all { it })
        assertEquals(1, refreshCalls.get())
        assertEquals(1, cookieSyncCalls.get())
        assertEquals("new-access-1", tokenStore.accessToken)
        assertEquals("new-refresh-1", tokenStore.refreshToken)
        assertEquals("admin", tokenStore.role)
    }

    @Test
    fun `refreshTokens skips network call when failedAccessToken was already rotated`() = runTest {
        val prefs = mockk<android.content.SharedPreferences>(relaxed = true)
        every { prefs.getString("saved_servers", null) } returns """[{"id":"default","url":"https://books.example.com"}]"""
        every { prefs.getString("active_server_id", null) } returns "default"
        val ctx = mockk<Context>(relaxed = true)
        every { ctx.getSharedPreferences(any(), any()) } returns prefs

        val serverConfig = ServerConfigStore(ctx)
        val tokenStore = MemoryTokenStorage().apply {
            accessToken = "new-access-1"
            refreshToken = "new-refresh-1"
        }
        val refreshCalls = AtomicInteger(0)

        val client = OkHttpClient.Builder()
            .addInterceptor { chain ->
                refreshCalls.incrementAndGet()
                Response.Builder()
                    .request(chain.request())
                    .protocol(Protocol.HTTP_1_1)
                    .code(500)
                    .message("Should not be called")
                    .body("".toResponseBody("application/json".toMediaType()))
                    .build()
            }
            .build()

        val apiClient = ApiClient(
            serverConfigStore = serverConfig,
            authTokenStore = tokenStore,
            cookieSyncer = CookieSyncer { _, _, _ -> },
            httpClient = client,
        )

        val ok = apiClient.refreshTokens(force = false, failedAccessToken = "old-access")
        assertTrue(ok)
        assertEquals(0, refreshCalls.get())
    }

    @Test
    fun `refreshTokensDetailed distinguishes UNAUTHORIZED from TRANSIENT_ERROR and preserves tokens on network failure`() = runTest {
        val prefs = mockk<android.content.SharedPreferences>(relaxed = true)
        every { prefs.getString("saved_servers", null) } returns """[{"id":"default","url":"https://books.example.com"}]"""
        every { prefs.getString("active_server_id", null) } returns "default"
        val ctx = mockk<Context>(relaxed = true)
        every { ctx.getSharedPreferences(any(), any()) } returns prefs

        val serverConfig = ServerConfigStore(ctx)
        val tokenStore = MemoryTokenStorage()
        var mode = "io"

        val client = OkHttpClient.Builder()
            .addInterceptor { chain ->
                when (mode) {
                    "io" -> throw java.io.IOException("Network unreachable")
                    "503" -> Response.Builder()
                        .request(chain.request())
                        .protocol(Protocol.HTTP_1_1)
                        .code(503)
                        .message("Service Unavailable")
                        .body("".toResponseBody("application/json".toMediaType()))
                        .build()
                    else -> Response.Builder()
                        .request(chain.request())
                        .protocol(Protocol.HTTP_1_1)
                        .code(401)
                        .message("Unauthorized")
                        .body("".toResponseBody("application/json".toMediaType()))
                        .build()
                }
            }
            .build()

        val apiClient = ApiClient(
            serverConfigStore = serverConfig,
            authTokenStore = tokenStore,
            cookieSyncer = CookieSyncer { _, _, _ -> },
            httpClient = client,
        )

        assertEquals(TokenRefreshResult.TRANSIENT_ERROR, apiClient.refreshTokensDetailed(force = true))
        mode = "503"
        assertEquals(TokenRefreshResult.TRANSIENT_ERROR, apiClient.refreshTokensDetailed(force = true))
        mode = "401"
        assertEquals(TokenRefreshResult.UNAUTHORIZED, apiClient.refreshTokensDetailed(force = true))
        assertEquals("old-access", tokenStore.accessToken)
        assertEquals("old-refresh", tokenStore.refreshToken)
    }
}
