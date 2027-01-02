package com.audiobookserver.app.data

import android.content.Context
import io.mockk.every
import io.mockk.mockk
import java.util.concurrent.atomic.AtomicInteger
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

class ApiClientRefreshTest {

    private class MemoryTokenStorage : TokenStorage {
        override var accessToken: String? = "old-access"
        override var refreshToken: String? = "old-refresh"
        override var sessionId: String? = "sess-1"
        override var username: String? = "alice"
        var role: String? = null
        var saveCalls: Int = 0
        var lastSavedServerId: String? = null

        override fun saveTokens(
            accessToken: String,
            refreshToken: String,
            sessionId: String?,
            username: String?,
            role: String?,
            serverId: String?,
        ) {
            this.accessToken = accessToken
            this.refreshToken = refreshToken
            this.sessionId = sessionId
            this.username = username
            if (role != null) this.role = role
            this.saveCalls += 1
            this.lastSavedServerId = serverId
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
        assertEquals("default", tokenStore.lastSavedServerId)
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

    private fun createInMemoryServerConfig(vararg servers: SavedServer, activeId: String): ServerConfigStore {
        val backing = mutableMapOf<String, String>()
        val editor = mockk<android.content.SharedPreferences.Editor>(relaxed = true)
        every { editor.putString(any(), any()) } answers {
            backing[firstArg()] = secondArg()
            editor
        }
        every { editor.remove(any()) } answers {
            backing.remove(firstArg())
            editor
        }
        val prefs = mockk<android.content.SharedPreferences>(relaxed = true)
        every { prefs.getString(any(), any()) } answers { backing[firstArg()] ?: secondArg() }
        every { prefs.edit() } returns editor
        val ctx = mockk<Context>(relaxed = true)
        every { ctx.applicationContext } returns ctx
        every { ctx.getSharedPreferences(any(), any()) } returns prefs

        val json = kotlinx.serialization.json.Json { encodeDefaults = true }
        backing["saved_servers"] = json.encodeToString(
            kotlinx.serialization.builtins.ListSerializer(SavedServer.serializer()),
            servers.toList(),
        )
        backing["active_server_id"] = activeId
        return ServerConfigStore(ctx)
    }

    @Test
    fun `refreshTokensDetailed aborts token save and cookie sync when active server switches mid-flight`() = runTest {
        val serverConfig = createInMemoryServerConfig(
            SavedServer(id = "srv-a", url = "https://a.example.com"),
            SavedServer(id = "srv-b", url = "https://b.example.com"),
            activeId = "srv-a",
        )
        val tokenStore = MemoryTokenStorage()
        val cookieSyncCalls = AtomicInteger(0)

        val client = OkHttpClient.Builder()
            .addInterceptor { chain ->
                // Simulate user switching active server while refresh request is in flight
                serverConfig.setActiveServer("srv-b")
                val body = """
                    {
                      "accessToken": "stale-a-access",
                      "refreshToken": "stale-a-refresh",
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
            cookieSyncer = CookieSyncer { _, _, _ -> cookieSyncCalls.incrementAndGet() },
            httpClient = client,
        )

        val result = apiClient.refreshTokensDetailed(force = true)

        assertEquals(TokenRefreshResult.TRANSIENT_ERROR, result)
        assertEquals(0, tokenStore.saveCalls)
        assertEquals(0, cookieSyncCalls.get())
        assertEquals("old-access", tokenStore.accessToken)
    }

    @Test
    fun `refreshTokensDetailed aborts token save and cookie sync when user logs out mid-flight`() = runTest {
        val serverConfig = createInMemoryServerConfig(
            SavedServer(id = "srv-a", url = "https://a.example.com"),
            activeId = "srv-a",
        )
        val tokenStore = MemoryTokenStorage()
        val cookieSyncCalls = AtomicInteger(0)

        val client = OkHttpClient.Builder()
            .addInterceptor { chain ->
                // Simulate explicit logout clearing tokens while refresh request is in flight
                tokenStore.clear()
                val body = """
                    {
                      "accessToken": "resurrected-access",
                      "refreshToken": "resurrected-refresh",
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
            cookieSyncer = CookieSyncer { _, _, _ -> cookieSyncCalls.incrementAndGet() },
            httpClient = client,
        )

        val result = apiClient.refreshTokensDetailed(force = true)

        assertEquals(TokenRefreshResult.UNAUTHORIZED, result)
        assertEquals(0, tokenStore.saveCalls)
        assertEquals(0, cookieSyncCalls.get())
        assertEquals(null, tokenStore.accessToken)
        assertEquals(null, tokenStore.refreshToken)
    }

    @Test
    fun `executeAuthorized aborts 401 retry if active server switches during refresh`() = runTest {
        val prefs = mockk<android.content.SharedPreferences>(relaxed = true)
        every { prefs.getString("saved_servers", null) } returns
            """[{"id":"srv-a","url":"https://a.example.com"},{"id":"srv-b","url":"https://b.example.com"}]"""
        every { prefs.getString("active_server_id", null) } returns "srv-a"
        val editor = mockk<android.content.SharedPreferences.Editor>(relaxed = true)
        every { prefs.edit() } returns editor
        every { editor.putString(any(), any()) } returns editor
        val ctx = mockk<Context>(relaxed = true)
        every { ctx.getSharedPreferences(any(), any()) } returns prefs

        val serverConfig = ServerConfigStore(ctx)
        val tokenStore = object : TokenStorage {
            override var accessToken: String? = "token-a"
            override var refreshToken: String? = "refresh-a"
            override var sessionId: String? = "sess-a"
            override var username: String? = "alice"
            override fun saveTokens(
                accessToken: String,
                refreshToken: String,
                sessionId: String?,
                username: String?,
                role: String?,
                serverId: String?,
            ) {
                this.accessToken = accessToken
                this.refreshToken = refreshToken
            }
            override fun clear() {}
        }

        val retryLeakedToServerA = java.util.concurrent.atomic.AtomicBoolean(false)
        val client = OkHttpClient.Builder()
            .addInterceptor { chain ->
                val req = chain.request()
                val url = req.url.toString()
                if (url.startsWith("https://a.example.com/api/books/")) {
                    if (req.header("Authorization") == "Bearer token-b") {
                        retryLeakedToServerA.set(true)
                    }
                    Response.Builder()
                        .request(req)
                        .protocol(Protocol.HTTP_1_1)
                        .code(401)
                        .message("Unauthorized")
                        .body("{}".toResponseBody("application/json".toMediaType()))
                        .build()
                } else {
                    // Simulate server switching from srv-a to srv-b while refresh completes
                    serverConfig.setActiveServer("srv-b")
                    tokenStore.accessToken = "token-b"
                    val body = """
                        {
                          "accessToken": "token-b",
                          "refreshToken": "refresh-b",
                          "expiresIn": 900,
                          "sessionId": "sess-b",
                          "user": { "id": "u1", "username": "alice", "role": "admin", "createdAt": "2026-01-01T00:00:00Z" }
                        }
                    """.trimIndent()
                    Response.Builder()
                        .request(req)
                        .protocol(Protocol.HTTP_1_1)
                        .code(200)
                        .message("OK")
                        .body(body.toResponseBody("application/json".toMediaType()))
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

        val result = runCatching { apiClient.getBook("book-1") }
        assertTrue(result.isFailure)
        assertEquals(false, retryLeakedToServerA.get())
    }
}
