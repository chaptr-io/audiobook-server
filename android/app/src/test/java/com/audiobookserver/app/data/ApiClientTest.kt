package com.audiobookserver.app.data

import android.content.Context
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.util.concurrent.atomic.AtomicInteger

class ApiClientTest {

    private class MemoryTokenStorage(
        override var accessToken: String? = "initial-access",
        override var refreshToken: String? = "initial-refresh",
    ) : TokenStorage {
        override var sessionId: String? = "sess-1"
        override var username: String? = "alice"
        var role: String? = "admin"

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

    private fun createServerConfig(): ServerConfigStore {
        val prefs = mockk<android.content.SharedPreferences>(relaxed = true)
        every { prefs.getString("saved_servers", null) } returns """[{"id":"default","url":"https://books.example.com"}]"""
        every { prefs.getString("active_server_id", null) } returns "default"
        val ctx = mockk<Context>(relaxed = true)
        every { ctx.getSharedPreferences(any(), any()) } returns prefs
        return ServerConfigStore(ctx)
    }

    @Test
    fun `executeAuthorized retries once after 401 by refreshing tokens`() = runTest {
        val tokenStore = MemoryTokenStorage()
        val apiCalls = AtomicInteger(0)
        val client = OkHttpClient.Builder()
            .addInterceptor { chain ->
                val req = chain.request()
                when {
                    req.url.encodedPath == "/api/auth/refresh" -> {
                        val body = """
                            {
                              "accessToken": "fresh-access",
                              "refreshToken": "fresh-refresh",
                              "expiresIn": 900,
                              "sessionId": "sess-1",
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
                    req.url.encodedPath == "/api/preferences" -> {
                        val attempt = apiCalls.incrementAndGet()
                        if (attempt == 1) {
                            Response.Builder()
                                .request(req)
                                .protocol(Protocol.HTTP_1_1)
                                .code(401)
                                .message("Unauthorized")
                                .body("""{"error":"expired"}""".toResponseBody("application/json".toMediaType()))
                                .build()
                        } else {
                            assertEquals("Bearer fresh-access", req.header("Authorization"))
                            Response.Builder()
                                .request(req)
                                .protocol(Protocol.HTTP_1_1)
                                .code(200)
                                .message("OK")
                                .body("""{"rewindSec":20,"forwardSec":30}""".toResponseBody("application/json".toMediaType()))
                                .build()
                        }
                    }
                    else -> error("Unexpected path: ${req.url.encodedPath}")
                }
            }
            .build()

        val apiClient = ApiClient(
            serverConfigStore = createServerConfig(),
            authTokenStore = tokenStore,
            cookieSyncer = CookieSyncer { _, _, _ -> },
            httpClient = client,
        )

        val prefs = apiClient.getPreferences()
        assertEquals(20, prefs.rewindSec)
        assertEquals(30, prefs.forwardSec)
        assertEquals(2, apiCalls.get())
        assertEquals("fresh-access", tokenStore.accessToken)
    }

    @Test
    fun `downloadTrackToFile resumes partial file via HTTP 206 Range and atomically renames`() = runTest {
        val tempDir = Files.createTempDirectory("apiclient-dl-test").toFile()
        try {
            val destFile = File(tempDir, "track1.mp3")
            val partFile = File(tempDir, "track1.mp3.part")
            partFile.writeBytes("HELLO".toByteArray())

            val seenRangeHeader = mutableListOf<String?>()
            val client = OkHttpClient.Builder()
                .addInterceptor { chain ->
                    val req = chain.request()
                    seenRangeHeader.add(req.header("Range"))
                    Response.Builder()
                        .request(req)
                        .protocol(Protocol.HTTP_1_1)
                        .code(206)
                        .message("Partial Content")
                        .header("Content-Range", "bytes 5-10/11")
                        .header("Content-Length", "6")
                        .body(" WORLD".toByteArray().toResponseBody("audio/mpeg".toMediaType()))
                        .build()
                }
                .build()

            val apiClient = ApiClient(
                serverConfigStore = createServerConfig(),
                authTokenStore = MemoryTokenStorage(),
                cookieSyncer = CookieSyncer { _, _, _ -> },
                httpClient = client,
            )

            val bytes = apiClient.downloadTrackToFile("track-1", destFile) { _, _ -> }
            assertEquals(11L, bytes)
            assertEquals(listOf("bytes=5-"), seenRangeHeader)
            assertTrue(destFile.exists())
            assertTrue(!partFile.exists())
            assertArrayEquals("HELLO WORLD".toByteArray(), destFile.readBytes())
        } finally {
            tempDir.deleteRecursively()
        }
    }

    @Test
    fun `downloadTrackToFile resets stale part file on HTTP 416 and retries from byte 0`() = runTest {
        val tempDir = Files.createTempDirectory("apiclient-416-test").toFile()
        try {
            val destFile = File(tempDir, "track2.mp3")
            val partFile = File(tempDir, "track2.mp3.part")
            partFile.writeBytes("STALE-OVERSIZED-PART".toByteArray())

            val attempts = AtomicInteger(0)
            val client = OkHttpClient.Builder()
                .addInterceptor { chain ->
                    val req = chain.request()
                    if (attempts.incrementAndGet() == 1) {
                        Response.Builder()
                            .request(req)
                            .protocol(Protocol.HTTP_1_1)
                            .code(416)
                            .message("Range Not Satisfiable")
                            .body("".toResponseBody("text/plain".toMediaType()))
                            .build()
                    } else {
                        assertEquals(null, req.header("Range"))
                        Response.Builder()
                            .request(req)
                            .protocol(Protocol.HTTP_1_1)
                            .code(200)
                            .message("OK")
                            .header("Content-Length", "4")
                            .body("FULL".toByteArray().toResponseBody("audio/mpeg".toMediaType()))
                            .build()
                    }
                }
                .build()

            val apiClient = ApiClient(
                serverConfigStore = createServerConfig(),
                authTokenStore = MemoryTokenStorage(),
                cookieSyncer = CookieSyncer { _, _, _ -> },
                httpClient = client,
            )

            val bytes = apiClient.downloadTrackToFile("track-2", destFile) { _, _ -> }
            assertEquals(4L, bytes)
            assertEquals(2, attempts.get())
            assertArrayEquals("FULL".toByteArray(), destFile.readBytes())
        } finally {
            tempDir.deleteRecursively()
        }
    }
}
