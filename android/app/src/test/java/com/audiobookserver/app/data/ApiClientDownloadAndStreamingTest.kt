package com.audiobookserver.app.data

import android.net.Uri
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSpec
import com.audiobookserver.app.media.AuthenticatedDataSourceFactory
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.io.IOException

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ApiClientDownloadAndStreamingTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private lateinit var server: MockWebServer

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun createClient(
        accessToken: String? = "access-1",
        refreshToken: String? = "refresh-1",
    ): Pair<ApiClient, InMemoryTokenStorage> {
        val baseUrl = server.url("/").toString().trimEnd('/')
        val config = mockk<ServerConfigStore>(relaxed = true)
        every { config.serverUrl } returns baseUrl
        every { config.activeServerId } returns "srv-1"
        val tokens = InMemoryTokenStorage(accessToken, refreshToken)
        val client = ApiClient(
            serverConfigStore = config,
            authTokenStore = tokens,
            cookieSyncer = CookieSyncer { _, _, _ -> },
            httpClient = OkHttpClient(),
        )
        return client to tokens
    }

    private class InMemoryTokenStorage(
        override var accessToken: String? = null,
        override var refreshToken: String? = null,
    ) : TokenStorage {
        override var sessionId: String? = "sess-1"
        override var username: String? = "tester"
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
            sessionId = null
        }
    }

    @Test
    fun `downloadTrackToFile persists ETag sidecar and sends If-Range on 206 resume`() = runTest {
        val (client, _) = createClient()
        val destFile = File(tempFolder.root, "track-1.mp3")
        val partFile = File(tempFolder.root, "track-1.mp3.part")
        val etagFile = File(tempFolder.root, "track-1.mp3.part.etag")

        // Simulate prior interrupted download with 4 bytes written and matching ETag
        partFile.writeBytes("ABCD".toByteArray())
        etagFile.writeText("\"etag-v1\"")

        server.enqueue(
            MockResponse()
                .setResponseCode(206)
                .addHeader("ETag", "\"etag-v1\"")
                .addHeader("Content-Range", "bytes 4-9/10")
                .setBody("EFGHIJ")
        )

        val progressUpdates = mutableListOf<Pair<Long, Long>>()
        val written = client.downloadTrackToFile("trk-1", destFile, expectedSizeBytes = 10L) { cur, tot ->
            progressUpdates.add(cur to tot)
        }

        val req = server.takeRequest()
        assertEquals("/api/tracks/trk-1/download", req.path)
        assertEquals("Bearer access-1", req.getHeader("Authorization"))
        assertEquals("bytes=4-", req.getHeader("Range"))
        assertEquals("\"etag-v1\"", req.getHeader("If-Range"))
        assertEquals(10L, written)
        assertArrayEquals("ABCDEFGHIJ".toByteArray(), destFile.readBytes())
        assertFalse(partFile.exists())
        assertFalse(etagFile.exists())
        assertTrue(progressUpdates.last() == (10L to 10L))
    }

    @Test
    fun `downloadTrackToFile restarts cleanly when server returns 200 on If-Range ETag mismatch`() = runTest {
        val (client, _) = createClient()
        val destFile = File(tempFolder.root, "track-2.mp3")
        val partFile = File(tempFolder.root, "track-2.mp3.part")
        val etagFile = File(tempFolder.root, "track-2.mp3.part.etag")

        // Stale part with old ETag of the SAME total size (10 bytes)
        partFile.writeBytes("OLD!".toByteArray())
        etagFile.writeText("\"etag-old\"")

        // Server rejects If-Range mismatch by serving full 200 with new ETag
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .addHeader("ETag", "\"etag-new\"")
                .setBody("0123456789")
        )

        val written = client.downloadTrackToFile("trk-2", destFile, expectedSizeBytes = 10L) { _, _ -> }

        val req = server.takeRequest()
        assertEquals("\"etag-old\"", req.getHeader("If-Range"))
        assertEquals(10L, written)
        assertArrayEquals("0123456789".toByteArray(), destFile.readBytes())
        assertFalse(etagFile.exists())
    }

    @Test
    fun `downloadTrackToFile handles 401 token refresh and 416 range reset cleanly`() = runTest {
        val (client, tokens) = createClient(accessToken = "expired-tok", refreshToken = "rt-1")
        val destFile = File(tempFolder.root, "track-3.mp3")
        val partFile = File(tempFolder.root, "track-3.mp3.part")
        partFile.writeBytes("STALE_BYTES_PAST_EOF".toByteArray())

        // 1. Initial download -> 401
        server.enqueue(MockResponse().setResponseCode(401))
        // 2. Refresh -> 200 with new tokens
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .addHeader("Content-Type", "application/json")
                .setBody(
                    """{"accessToken":"fresh-tok","refreshToken":"rt-2","expiresIn":900,"sessionId":"s2","user":{"id":"u1","username":"tester","role":"user","createdAt":"2026-01-01T00:00:00Z"}}"""
                )
        )
        // 3. Retry with Range -> 416 Range Not Satisfiable
        server.enqueue(MockResponse().setResponseCode(416))
        // 4. Clean restart from byte 0 -> 200 full payload
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .addHeader("ETag", "\"etag-fresh\"")
                .setBody("HELLO")
        )

        val written = client.downloadTrackToFile("trk-3", destFile, expectedSizeBytes = 5L) { _, _ -> }

        assertEquals(5L, written)
        assertEquals("fresh-tok", tokens.accessToken)
        assertArrayEquals("HELLO".toByteArray(), destFile.readBytes())
        assertEquals(4, server.requestCount)
        server.takeRequest() // 401
        val refreshReq = server.takeRequest()
        assertEquals("/api/auth/refresh", refreshReq.path)
        val rangeReq = server.takeRequest()
        assertEquals("Bearer fresh-tok", rangeReq.getHeader("Authorization"))
        assertTrue(rangeReq.getHeader("Range") != null)
        val restartReq = server.takeRequest()
        assertNull(restartReq.getHeader("Range"))
    }

    @Test
    fun `downloadTrackToFile rejects mismatched 206 Content-Range total and restarts from byte 0`() = runTest {
        val (client, _) = createClient()
        val destFile = File(tempFolder.root, "track-4.mp3")
        val partFile = File(tempFolder.root, "track-4.mp3.part")
        partFile.writeBytes("1234".toByteArray())

        // 206 reports total 999 != expectedSizeBytes 8
        server.enqueue(
            MockResponse()
                .setResponseCode(206)
                .addHeader("Content-Range", "bytes 4-7/999")
                .setBody("5678")
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("ABCDEFGH")
        )

        val written = client.downloadTrackToFile("trk-4", destFile, expectedSizeBytes = 8L) { _, _ -> }
        assertEquals(8L, written)
        assertArrayEquals("ABCDEFGH".toByteArray(), destFile.readBytes())
        assertEquals(2, server.requestCount)
    }

    @Test
    fun `downloadTrackToFile throws IOException on truncated body without promoting corrupt part`() = runTest {
        val (client, _) = createClient()
        val destFile = File(tempFolder.root, "track-5.mp3")
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("SHORT")
                .setHeader("Content-Length", "100")
                .setSocketPolicy(SocketPolicy.DISCONNECT_AT_END)
        )

        try {
            client.downloadTrackToFile("trk-5", destFile, expectedSizeBytes = 100L) { _, _ -> }
            fail("Expected IOException on truncated download")
        } catch (_: IOException) {
            // Expected
        }
        assertFalse(destFile.exists())
    }

    @Test
    fun `exchangeSsoTicket omits null codeVerifier over real HTTP wire`() = runTest {
        val (client, _) = createClient()
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .addHeader("Content-Type", "application/json")
                .setBody(
                    """{"accessToken":"sso-at","refreshToken":"sso-rt","expiresIn":900,"sessionId":"s-sso","user":{"id":"u1","username":"sso","role":"user","createdAt":"2026-01-01T00:00:00Z"}}"""
                )
        )

        val res = client.exchangeSsoTicket(ticket = "tkt-abc", deviceName = null, codeVerifier = null)
        assertEquals("sso-at", res.getOrThrow().accessToken)
        val req = server.takeRequest()
        assertEquals("/api/auth/sso/exchange", req.path)
        val body = req.body.readUtf8()
        assertFalse("Wire JSON must not send null codeVerifier: $body", body.contains("codeVerifier"))
        assertFalse("Wire JSON must not send null deviceName: $body", body.contains("deviceName"))
    }

    @Test
    fun `AuthenticatedDataSourceFactory attaches Bearer on same-origin, refreshes on 401, and omits Bearer cross-origin`() {
        val (client, tokens) = createClient(accessToken = "old-stream-tok", refreshToken = "rt-stream")
        val factory = AuthenticatedDataSourceFactory(client)

        // 1. Same-origin stream returns 401 -> refreshes -> retries with new token -> 200 audio bytes
        server.enqueue(MockResponse().setResponseCode(401))
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .addHeader("Content-Type", "application/json")
                .setBody(
                    """{"accessToken":"new-stream-tok","refreshToken":"rt-stream-2","expiresIn":900,"sessionId":"s3","user":{"id":"u1","username":"tester","role":"user","createdAt":"2026-01-01T00:00:00Z"}}"""
                )
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("STREAM_OK")
        )

        val ds = factory.createDataSource()
        val uri = Uri.parse(server.url("/api/tracks/trk-1/stream").toString())

        try {
            ds.open(DataSpec(uri))
            val buf = ByteArray(32)
            val n = ds.read(buf, 0, buf.size)
            assertEquals("STREAM_OK", String(buf, 0, n))
        } finally {
            ds.close()
        }

        assertEquals("new-stream-tok", tokens.accessToken)
        val firstReq = server.takeRequest()
        assertEquals("Bearer old-stream-tok", firstReq.getHeader("Authorization"))
        val refreshReq = server.takeRequest()
        assertEquals("/api/auth/refresh", refreshReq.path)
        val retryReq = server.takeRequest()
        assertEquals("Bearer new-stream-tok", retryReq.getHeader("Authorization"))

        // 2. Cross-origin request to a second server must NOT attach Bearer token
        val otherServer = MockWebServer()
        otherServer.start()
        try {
            otherServer.enqueue(MockResponse().setResponseCode(200).setBody("OTHER"))
            val otherUri = Uri.parse(otherServer.url("/audio.mp3").toString())
            val otherDs = factory.createDataSource()
            try {
                otherDs.open(DataSpec(otherUri))
                val buf = ByteArray(16)
                val n = otherDs.read(buf, 0, buf.size)
                assertEquals("OTHER", String(buf, 0, n))
            } finally {
                otherDs.close()
            }
            val otherReq = otherServer.takeRequest()
            assertNull("Cross-origin request must not leak Bearer token", otherReq.getHeader("Authorization"))
        } finally {
            otherServer.shutdown()
        }
    }
}
