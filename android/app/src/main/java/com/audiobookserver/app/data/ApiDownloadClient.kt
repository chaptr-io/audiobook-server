package com.audiobookserver.app.data

import java.io.Closeable
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.coroutineContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.DisposableHandle
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response

internal fun replaceFileAtomically(tempFile: File, destFile: File) {
    if (destFile.exists()) {
        destFile.delete()
    }
    if (!tempFile.renameTo(destFile)) {
        tempFile.copyTo(destFile, overwrite = true)
        tempFile.delete()
    }
}

private class CancellableCallSession(
    private val client: OkHttpClient,
    private val job: Job?,
) : Closeable {
    private var activeHandle: DisposableHandle? = null
    private var activeResponse: Response? = null

    fun execute(request: Request): Response {
        closeCurrent()
        val call = client.newCall(request)
        val handle = job?.invokeOnCompletion { cause ->
            if (cause is CancellationException) {
                call.cancel()
            }
        }
        return try {
            val response = call.execute()
            activeHandle = handle
            activeResponse = response
            response
        } catch (err: Throwable) {
            handle?.dispose()
            throw err
        }
    }

    fun closeCurrent() {
        val response = activeResponse
        activeResponse = null
        val handle = activeHandle
        activeHandle = null
        try {
            response?.close()
        } finally {
            handle?.dispose()
        }
    }

    override fun close() {
        closeCurrent()
    }
}

internal class ApiDownloadClient(
    private val authTokenStore: TokenStorage,
    httpClient: OkHttpClient,
    private val refreshTokensDetailed: suspend (force: Boolean, failedAccessToken: String?) -> TokenRefreshResult,
    private val resolvedServerId: () -> String?,
    private val baseUrl: () -> String?,
    private val isSameOriginAsServer: (url: String) -> Boolean,
    private val enc: (String) -> String,
) {
    private val downloadHttpClient: OkHttpClient = httpClient.newBuilder()
        .callTimeout(0, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

    internal suspend fun <R> executeAuthorizedStream(
        url: String,
        requireInitialToken: Boolean,
        serverChangedMessage: String,
        throwOnRetryUnauthorized: Boolean = false,
        buildRequest: (accessToken: String?) -> Request,
        consume: suspend (
            response: Response,
            activeToken: String?,
            replaceCall: (Request) -> Response,
        ) -> R,
    ): R = withContext(Dispatchers.IO) {
        val expectedServerId = resolvedServerId()
        CancellableCallSession(downloadHttpClient, coroutineContext[Job]).use { session ->
            var token = authTokenStore.accessToken
            if (requireInitialToken && token == null) {
                throw AuthExpiredException("Not authenticated")
            }
            var response = session.execute(buildRequest(token))
            if (response.code == 401) {
                session.closeCurrent()
                when (refreshTokensDetailed(false, token)) {
                    TokenRefreshResult.OK -> Unit
                    TokenRefreshResult.UNAUTHORIZED -> throw AuthExpiredException("Authentication expired")
                    TokenRefreshResult.TRANSIENT_ERROR -> throw IOException("Temporary token refresh failure")
                }
                if (resolvedServerId() != expectedServerId || !isSameOriginAsServer(url)) {
                    throw IOException(serverChangedMessage)
                }
                token = authTokenStore.accessToken
                if (requireInitialToken && token == null) {
                    throw AuthExpiredException("Authentication expired")
                }
                response = session.execute(buildRequest(token))
                if (throwOnRetryUnauthorized && response.code == 401) {
                    throw AuthExpiredException("Authentication expired")
                }
            }
            consume(response, token) { followUpRequest ->
                session.execute(followUpRequest)
            }
        }
    }

    /**
     * Downloads the latest Android APK from `/api/mobile/android/apk` using OkHttp so it honors
     * Bearer auth, automatic 401 refresh, and `network_security_config.xml` user/private CAs.
     */
    suspend fun downloadApkToFile(
        targetFile: File,
        onProgress: ((bytesRead: Long, totalBytes: Long) -> Unit)? = null,
    ): Result<File> = withContext(Dispatchers.IO) {
        runCatching {
            val base = baseUrl() ?: throw IOException("Server URL not configured")
            val apkUrl = "$base/api/mobile/android/apk"
            targetFile.parentFile?.mkdirs()
            val tmpFile = File(targetFile.parentFile, "${targetFile.name}.tmp")

            try {
                executeAuthorizedStream(
                    url = apkUrl,
                    requireInitialToken = false,
                    serverChangedMessage = "Active server changed during APK download",
                    throwOnRetryUnauthorized = true,
                    buildRequest = { accessToken ->
                        val reqBuilder = Request.Builder().url(apkUrl).get()
                        if (!accessToken.isNullOrBlank()) {
                            reqBuilder.header("Authorization", "Bearer $accessToken")
                        }
                        reqBuilder.build()
                    },
                ) { res, _, _ ->
                    if (!res.isSuccessful) {
                        throw ApiHttpException(res.code, "APK download failed (HTTP ${res.code})")
                    }
                    val body = res.body
                    val total = body.contentLength()
                    var readTotal = 0L
                    tmpFile.delete()
                    FileOutputStream(tmpFile).use { out ->
                        body.byteStream().use { input ->
                            val buf = ByteArray(32 * 1024)
                            while (true) {
                                coroutineContext.ensureActive()
                                val n = input.read(buf)
                                if (n < 0) break
                                out.write(buf, 0, n)
                                readTotal += n
                                onProgress?.invoke(readTotal, total)
                            }
                        }
                        out.fd.sync()
                    }
                    if (readTotal <= 0L) {
                        tmpFile.delete()
                        throw IOException("Downloaded APK file is empty")
                    }
                }
                replaceFileAtomically(tmpFile, targetFile)
                targetFile
            } catch (e: Throwable) {
                tmpFile.delete()
                throw e
            }
        }
    }

    suspend fun downloadTrackToFile(
        trackId: String,
        destFile: File,
        expectedSizeBytes: Long = 0L,
        onProgress: (downloadedBytes: Long, totalBytes: Long) -> Unit,
    ): Long = withContext(Dispatchers.IO) {
        val base = baseUrl() ?: throw IOException("Server URL not configured")
        val url = "$base/api/tracks/${enc(trackId)}/download"
        destFile.parentFile?.mkdirs()
        val partFile = File(destFile.parentFile, "${destFile.name}.part")
        val etagFile = File(destFile.parentFile, "${destFile.name}.part.etag")

        var existingBytes = if (partFile.exists()) partFile.length() else 0L
        var existingEtag = if (existingBytes > 0L && etagFile.exists()) {
            runCatching { etagFile.readText().trim().takeIf { it.isNotEmpty() } }.getOrNull()
        } else {
            null
        }

        fun clearPartFiles() {
            partFile.delete()
            etagFile.delete()
            existingBytes = 0L
            existingEtag = null
        }

        fun buildTrackRequest(token: String, rangeStart: Long, ifRangeEtag: String?): Request {
            val builder = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .get()
            if (rangeStart > 0L) {
                builder.header("Range", "bytes=$rangeStart-")
                if (!ifRangeEtag.isNullOrBlank()) {
                    builder.header("If-Range", ifRangeEtag)
                }
            }
            return builder.build()
        }

        executeAuthorizedStream(
            url = url,
            requireInitialToken = true,
            serverChangedMessage = "Active server changed during track download",
            buildRequest = { token ->
                buildTrackRequest(token.orEmpty(), existingBytes, existingEtag)
            },
        ) { initialResponse, activeToken, replaceCall ->
            val token = activeToken ?: throw AuthExpiredException("Authentication expired")
            var activeResponse = initialResponse

            if (activeResponse.code == 416) {
                clearPartFiles()
                activeResponse = replaceCall(buildTrackRequest(token, 0L, null))
            }

            // Verify Content-Range total size on partial resume; if the server file changed, restart clean.
            if (activeResponse.code == 206 && existingBytes > 0L) {
                val contentRange = activeResponse.header("Content-Range")
                val rangeTotal = contentRange?.substringAfter('/', "")?.trim()?.toLongOrNull()
                val contentLenHeader = activeResponse.body.contentLength()
                val rangeMatches =
                    rangeTotal != null &&
                        (contentLenHeader <= 0L || existingBytes + contentLenHeader == rangeTotal) &&
                        (expectedSizeBytes <= 0L || rangeTotal == expectedSizeBytes)
                if (!rangeMatches) {
                    clearPartFiles()
                    activeResponse = replaceCall(buildTrackRequest(token, 0L, null))
                }
            }

            if (!activeResponse.isSuccessful) {
                throw ApiHttpException(activeResponse.code, "Download failed with HTTP ${activeResponse.code}")
            }
            val isAppend = activeResponse.code == 206 && existingBytes > 0L
            if (!isAppend && (partFile.exists() || etagFile.exists())) {
                clearPartFiles()
            }
            val responseEtag = activeResponse.header("ETag")?.trim()?.takeIf { it.isNotEmpty() }
            if (responseEtag != null) {
                try {
                    etagFile.writeText(responseEtag)
                } catch (_: Throwable) {
                    // Best-effort ETag sidecar persistence
                }
            }

            val body = activeResponse.body
            val contentLen = body.contentLength().coerceAtLeast(0L)
            val totalBytes = when {
                isAppend && contentLen > 0L -> existingBytes + contentLen
                contentLen > 0L -> contentLen
                else -> expectedSizeBytes
            }

            var written = existingBytes
            onProgress(written, totalBytes)

            FileOutputStream(partFile, isAppend).use { out ->
                body.byteStream().use { input ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        coroutineContext.ensureActive()
                        val read = input.read(buffer)
                        if (read < 0) break
                        out.write(buffer, 0, read)
                        written += read
                        onProgress(written, totalBytes)
                    }
                }
            }

            if (totalBytes > 0L && written != totalBytes) {
                throw IOException("Incomplete download: expected $totalBytes bytes, got $written")
            }

            replaceFileAtomically(partFile, destFile)
            etagFile.delete()
            written
        }
    }

    suspend fun downloadEbookToFile(
        bookId: String,
        ebookId: String,
        destFile: File,
        expectedSizeBytes: Long = 0L,
        onProgress: (downloadedBytes: Long, totalBytes: Long) -> Unit,
    ): Long = withContext(Dispatchers.IO) {
        val base = baseUrl() ?: throw IOException("Server URL not configured")
        val url = "$base/api/books/${enc(bookId)}/ebooks/${enc(ebookId)}/file"
        destFile.parentFile?.mkdirs()
        val tmpFile = File(destFile.parentFile, "${destFile.name}.part")

        executeAuthorizedStream(
            url = url,
            requireInitialToken = true,
            serverChangedMessage = "Active server changed during ebook download",
            buildRequest = { token ->
                Request.Builder()
                    .url(url)
                    .header("Authorization", "Bearer $token")
                    .get()
                    .build()
            },
        ) { response, _, _ ->
            if (!response.isSuccessful) {
                throw ApiHttpException(response.code, "Failed to download ebook (HTTP ${response.code})")
            }
            val body = response.body
            val contentLength = body.contentLength().takeIf { it > 0L } ?: expectedSizeBytes
            var written = 0L
            try {
                body.byteStream().use { input ->
                    tmpFile.outputStream().use { output ->
                        val buffer = ByteArray(32 * 1024)
                        while (true) {
                            coroutineContext.ensureActive()
                            val read = input.read(buffer)
                            if (read <= 0) break
                            output.write(buffer, 0, read)
                            written += read
                            onProgress(written, maxOf(contentLength, written))
                        }
                        output.flush()
                    }
                }
                replaceFileAtomically(tmpFile, destFile)
                written
            } catch (err: Throwable) {
                tmpFile.delete()
                throw err
            }
        }
    }
}
