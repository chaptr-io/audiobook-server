package com.audiobookserver.app.data

import android.content.Context
import android.content.SharedPreferences
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import com.audiobookserver.app.ui.ApkUpdateController
import io.mockk.every
import io.mockk.mockk
import java.io.File
import java.io.IOException
import kotlinx.coroutines.test.runTest
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ProdAuditWave4Test {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private class MemoryTokenStorage(
        override var accessToken: String? = "access-1",
        override var refreshToken: String? = "refresh-1",
        override var sessionId: String? = "sess-1",
        override var username: String? = "alice",
    ) : TokenStorage {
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
        }

        override fun clear() {
            accessToken = null
            refreshToken = null
        }
    }

    private fun createInMemoryServerConfig(
        vararg servers: SavedServer,
        activeId: String,
    ): Pair<ServerConfigStore, MutableMap<String, String>> {
        val backing = mutableMapOf<String, String>()
        val editor = mockk<SharedPreferences.Editor>(relaxed = true)
        every { editor.putString(any(), any()) } answers {
            backing[firstArg()] = secondArg()
            editor
        }
        every { editor.remove(any()) } answers {
            backing.remove(firstArg())
            editor
        }
        val prefs = mockk<SharedPreferences>(relaxed = true)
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
        return ServerConfigStore(ctx) to backing
    }

    @Test
    fun `default ApiClient disables cross-scheme SSL redirects so HTTPS cannot downgrade to HTTP`() {
        val (serverConfig, _) = createInMemoryServerConfig(
            SavedServer(id = "srv-1", url = "https://books.example.com"),
            activeId = "srv-1",
        )
        val client = ApiClient(
            serverConfigStore = serverConfig,
            authTokenStore = MemoryTokenStorage(),
            cookieSyncer = CookieSyncer { _, _, _ -> },
        )
        // Verify reflection on the constructed default OkHttpClient confirms followSslRedirects == false
        val field = ApiClient::class.java.getDeclaredField("httpClient")
        field.isAccessible = true
        val okHttp = field.get(client) as OkHttpClient
        assertFalse("httpClient must disable followSslRedirects to block HTTPS->HTTP downgrade", okHttp.followSslRedirects)
    }

    @Test
    fun `refreshTokensDetailed maps generic or HTML 403 to TRANSIENT_ERROR and account_disabled 403 to UNAUTHORIZED`() = runTest {
        val (serverConfig, _) = createInMemoryServerConfig(
            SavedServer(id = "srv-1", url = "https://books.example.com"),
            activeId = "srv-1",
        )
        val tokenStore = MemoryTokenStorage()
        var responseMode = "html403"

        val okHttp = OkHttpClient.Builder()
            .followSslRedirects(false)
            .addInterceptor { chain ->
                when (responseMode) {
                    "html403" -> Response.Builder()
                        .request(chain.request())
                        .protocol(Protocol.HTTP_1_1)
                        .code(403)
                        .message("Forbidden")
                        .header("Content-Type", "text/html")
                        .body("<html><body>WAF 403</body></html>".toResponseBody("text/html".toMediaType()))
                        .build()

                    "csrf403" -> Response.Builder()
                        .request(chain.request())
                        .protocol(Protocol.HTTP_1_1)
                        .code(403)
                        .message("Forbidden")
                        .header("Content-Type", "application/json")
                        .body("""{"error":"Cross-site request blocked"}""".toResponseBody("application/json".toMediaType()))
                        .build()

                    else -> Response.Builder()
                        .request(chain.request())
                        .protocol(Protocol.HTTP_1_1)
                        .code(403)
                        .message("Forbidden")
                        .header("Content-Type", "application/json")
                        .body("""{"error":"Account is disabled","code":"account_disabled"}""".toResponseBody("application/json".toMediaType()))
                        .build()
                }
            }
            .build()

        val apiClient = ApiClient(
            serverConfigStore = serverConfig,
            authTokenStore = tokenStore,
            cookieSyncer = CookieSyncer { _, _, _ -> },
            httpClient = okHttp,
        )

        assertEquals(TokenRefreshResult.TRANSIENT_ERROR, apiClient.refreshTokensDetailed(force = true))
        responseMode = "csrf403"
        assertEquals(TokenRefreshResult.TRANSIENT_ERROR, apiClient.refreshTokensDetailed(force = true))
        responseMode = "disabled403"
        assertEquals(TokenRefreshResult.UNAUTHORIZED, apiClient.refreshTokensDetailed(force = true))
    }

    @Test
    fun `checkHealth handles safe same-host HTTP to HTTPS redirect and rejects cross-host redirects`() = runTest {
        val (serverConfig, _) = createInMemoryServerConfig(
            SavedServer(id = "srv-1", url = "http://books.example.com"),
            activeId = "srv-1",
        )

        val okHttp = OkHttpClient.Builder()
            .followRedirects(true)
            .followSslRedirects(false)
            .addInterceptor { chain ->
                val url = chain.request().url
                when {
                    url.scheme == "http" && url.host == "books.example.com" -> Response.Builder()
                        .request(chain.request())
                        .protocol(Protocol.HTTP_1_1)
                        .code(301)
                        .message("Moved Permanently")
                        .header("Location", "https://books.example.com/health")
                        .body("".toResponseBody("text/plain".toMediaType()))
                        .build()

                    url.scheme == "https" && url.host == "books.example.com" -> Response.Builder()
                        .request(chain.request())
                        .protocol(Protocol.HTTP_1_1)
                        .code(200)
                        .message("OK")
                        .body("""{"status":"ok"}""".toResponseBody("application/json".toMediaType()))
                        .build()

                    else -> Response.Builder()
                        .request(chain.request())
                        .protocol(Protocol.HTTP_1_1)
                        .code(302)
                        .message("Found")
                        .header("Location", "https://evil.example.net/health")
                        .body("".toResponseBody("text/plain".toMediaType()))
                        .build()
                }
            }
            .build()

        val apiClient = ApiClient(
            serverConfigStore = serverConfig,
            authTokenStore = MemoryTokenStorage(),
            cookieSyncer = CookieSyncer { _, _, _ -> },
            httpClient = okHttp,
        )

        val upgraded = apiClient.checkHealth("http://books.example.com")
        assertTrue(upgraded.isSuccess)
        assertEquals("https://books.example.com", upgraded.getOrNull())

        val crossHost = apiClient.checkHealth("http://other.example.com")
        assertTrue("Cross-host redirect must fail health check", crossHost.isFailure)
        assertTrue(crossHost.exceptionOrNull() is IOException)
    }

    @Test
    fun `fetchHtmlDocumentDetailed distinguishes HTTP redirect from unreachable network`() = runTest {
        val server = MockWebServer()
        server.start()
        try {
            server.enqueue(
                MockResponse()
                    .setResponseCode(302)
                    .addHeader("Location", "https://books.example.com/"),
            )
            val baseUrl = server.url("/").toString().trimEnd('/')
            val (serverConfig, _) = createInMemoryServerConfig(
                SavedServer(id = "srv-1", url = baseUrl),
                activeId = "srv-1",
            )
            val apiClient = ApiClient(
                serverConfigStore = serverConfig,
                authTokenStore = MemoryTokenStorage(),
                cookieSyncer = CookieSyncer { _, _, _ -> },
            )

            val result = apiClient.fetchHtmlDocumentDetailed(baseUrl)
            assertTrue("Expected HtmlFetchResult.Redirect, got $result", result is HtmlFetchResult.Redirect)
            val redirect = result as HtmlFetchResult.Redirect
            assertEquals("https://books.example.com/", redirect.location)
            // Also verify resolveSameHostHttpsUpgrade upgrades matching host port 80 -> 443 and rejects cross-host
            assertEquals(
                "https://books.example.com",
                resolveSameHostHttpsUpgrade("http://books.example.com/", "https://books.example.com/"),
            )
            assertNull(
                resolveSameHostHttpsUpgrade("http://books.example.com/", "https://evil.example.net/"),
            )
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun `downloadApkToFile sends Bearer auth, refreshes on 401, and writes atomically`() = runTest {
        val server = MockWebServer()
        server.start()
        try {
            // 1. Initial APK request returns 401
            server.enqueue(MockResponse().setResponseCode(401))
            // 2. Refresh returns fresh tokens
            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .addHeader("Content-Type", "application/json")
                    .setBody(
                        """
                        {
                          "accessToken": "fresh-access",
                          "refreshToken": "fresh-refresh",
                          "expiresIn": 900,
                          "sessionId": "sess-1",
                          "user": { "id": "u1", "username": "alice", "role": "user", "createdAt": "2026-01-01T00:00:00Z" }
                        }
                        """.trimIndent(),
                    ),
            )
            // 3. Retried APK request succeeds with APK payload
            val apkBytes = "PK\u0003\u0004fake-apk-payload".toByteArray()
            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .addHeader("Content-Type", "application/vnd.android.package-archive")
                    .setBody(okio.Buffer().write(apkBytes)),
            )

            val baseUrl = server.url("/").toString().trimEnd('/')
            val (serverConfig, _) = createInMemoryServerConfig(
                SavedServer(id = "srv-1", url = baseUrl),
                activeId = "srv-1",
            )
            val tokenStore = MemoryTokenStorage(accessToken = "stale-access", refreshToken = "refresh-1")
            val apiClient = ApiClient(
                serverConfigStore = serverConfig,
                authTokenStore = tokenStore,
                cookieSyncer = CookieSyncer { _, _, _ -> },
            )

            val target = File(tempFolder.root, "update.apk")
            val res = apiClient.downloadApkToFile(target)
            assertTrue("Expected success, got ${res.exceptionOrNull()}", res.isSuccess)
            assertTrue(target.exists())
            assertEquals(apkBytes.toList(), target.readBytes().toList())
            assertFalse("Temp file must be cleaned up after atomic rename", File(tempFolder.root, "update.apk.tmp").exists())

            val req1 = server.takeRequest()
            assertEquals("Bearer stale-access", req1.getHeader("Authorization"))
            assertEquals("/api/mobile/android/apk", req1.path)
            val reqRefresh = server.takeRequest()
            assertEquals("/api/auth/refresh", reqRefresh.path)
            val req2 = server.takeRequest()
            assertEquals("Bearer fresh-access", req2.getHeader("Authorization"))
            assertEquals("/api/mobile/android/apk", req2.path)
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun `ServerConfigStore updateServerUrl upgrades URL in place while preserving serverId`() {
        val (serverConfig, _) = createInMemoryServerConfig(
            SavedServer(id = "srv-keep-id", url = "http://books.example.com", label = "Home"),
            activeId = "srv-keep-id",
        )

        val updated = serverConfig.updateServerUrl("srv-keep-id", "https://books.example.com/")
        assertEquals("srv-keep-id", updated?.id)
        assertEquals("https://books.example.com", updated?.url)
        assertEquals("Home", updated?.label)
        assertEquals("https://books.example.com", serverConfig.serverUrl)
        assertEquals(1, serverConfig.savedServers.size)
    }

    @Test
    fun `ApkUpdateController persists pending APK path in SharedPreferences across recreation`() {
        val backing = mutableMapOf<String, String>()
        val editor = mockk<SharedPreferences.Editor>(relaxed = true)
        every { editor.putString(any(), any()) } answers {
            backing[firstArg()] = secondArg()
            editor
        }
        every { editor.remove(any()) } answers {
            backing.remove(firstArg())
            editor
        }
        val prefs = mockk<SharedPreferences>(relaxed = true)
        every { prefs.getString(any(), any()) } answers { backing[firstArg()] ?: secondArg() }
        every { prefs.edit() } returns editor

        val appCtx = mockk<Context>(relaxed = true)
        every { appCtx.getSharedPreferences(any(), any()) } returns prefs
        val activity = mockk<ComponentActivity>(relaxed = true)
        every { activity.applicationContext } returns appCtx
        val launcher = mockk<ActivityResultLauncher<android.content.Intent>>(relaxed = true)

        val apk = tempFolder.newFile("persisted-update.apk").apply { writeText("apk-bytes") }
        backing["pending_apk_path"] = apk.absolutePath

        val controller = ApkUpdateController(activity, launcher)
        assertEquals(apk.absolutePath, controller.pendingInstallApkPath)
        assertTrue(controller.restoredPendingInstallAfterRestart)

        controller.clearPendingApkInstall()
        assertNull(controller.pendingInstallApkPath)
        assertFalse(backing.containsKey("pending_apk_path"))
    }
}
