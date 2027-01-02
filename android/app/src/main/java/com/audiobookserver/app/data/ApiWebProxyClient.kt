package com.audiobookserver.app.data

import com.audiobookserver.app.ui.WebAssetCache
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Dispatcher
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.ResponseBody
import java.io.ByteArrayOutputStream
import java.util.concurrent.TimeUnit

sealed class HtmlFetchResult {
    data class Ok(val bytes: ByteArray) : HtmlFetchResult()
    data class Redirect(val location: String, val upgradedServerUrl: String? = null) : HtmlFetchResult()
    data object Unreachable : HtmlFetchResult()
}

internal fun resolveSameHostHttpsUpgrade(currentUrl: String, redirectLocation: String?): String? {
    if (redirectLocation.isNullOrBlank()) return null
    val initial = currentUrl.toHttpUrlOrNull() ?: return null
    val resolved = initial.resolve(redirectLocation) ?: return null
    if (
        initial.scheme.equals("http", ignoreCase = true) &&
        initial.port == 80 &&
        resolved.scheme.equals("https", ignoreCase = true) &&
        resolved.port == 443 &&
        resolved.host.equals(initial.host, ignoreCase = true)
    ) {
        return "https://${initial.host}"
    }
    return null
}

internal class ApiWebProxyClient(
    private val authTokenStore: TokenStorage,
    private val httpClient: OkHttpClient,
    private val refreshTokens: suspend (force: Boolean, failedAccessToken: String?) -> Boolean,
    private val resolvedServerId: () -> String?,
    private val baseUrl: () -> String?,
    private val isSameOriginAsServer: (url: String) -> Boolean,
    private val enc: (String) -> String,
) {
    private val htmlRevalidateHttpClient: OkHttpClient = httpClient.newBuilder()
        .connectTimeout(4, TimeUnit.SECONDS)
        .readTimeout(6, TimeUnit.SECONDS)
        .callTimeout(8, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()
    private val coverHttpClient: OkHttpClient = httpClient.newBuilder()
        .connectTimeout(4, TimeUnit.SECONDS)
        .readTimeout(6, TimeUnit.SECONDS)
        .callTimeout(8, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .dispatcher(
            Dispatcher().apply {
                maxRequests = 16
                maxRequestsPerHost = 4
            }
        )
        .build()

    private fun readBoundedBytes(body: ResponseBody, maxBytes: Int): ByteArray? {
        val contentLength = body.contentLength()
        if (contentLength > maxBytes) return null
        val out = ByteArrayOutputStream(
            if (contentLength in 1..maxBytes) contentLength.toInt() else 16 * 1024,
        )
        val buf = ByteArray(16 * 1024)
        var total = 0
        body.byteStream().use { stream ->
            while (true) {
                val read = stream.read(buf)
                if (read <= 0) break
                total += read
                if (total > maxBytes) return null
                out.write(buf, 0, read)
            }
        }
        return if (total <= 0) null else out.toByteArray()
    }

    suspend fun fetchHtmlDocumentDetailed(
        url: String,
        cookieHeader: String? = null,
    ): HtmlFetchResult = withContext(Dispatchers.IO) {
        runCatching {
            val sameOrigin = isSameOriginAsServer(url)
            val builder = Request.Builder()
                .url(url)
                .header("Accept", "text/html,application/xhtml+xml")
                .header("Cache-Control", "no-cache")
                .get()
            if (sameOrigin && !cookieHeader.isNullOrBlank()) {
                builder.header("Cookie", cookieHeader)
            }
            htmlRevalidateHttpClient.newCall(builder.build()).execute().use { res ->
                if (res.isRedirect) {
                    val location = res.header("Location").orEmpty()
                    val upgraded = resolveSameHostHttpsUpgrade(url, location)
                    return@use HtmlFetchResult.Redirect(location = location, upgradedServerUrl = upgraded)
                }
                if (!res.isSuccessful) return@use HtmlFetchResult.Unreachable
                val ct = res.header("Content-Type")?.lowercase().orEmpty()
                if (!ct.contains("text/html")) return@use HtmlFetchResult.Unreachable
                val bytes = res.body.bytes()
                if (bytes.isEmpty()) return@use HtmlFetchResult.Unreachable
                val head = String(bytes, 0, minOf(bytes.size, 512), Charsets.UTF_8).lowercase()
                if (!head.contains("<!doctype html") && !head.contains("<html")) {
                    return@use HtmlFetchResult.Unreachable
                }
                HtmlFetchResult.Ok(bytes)
            }
        }.getOrDefault(HtmlFetchResult.Unreachable)
    }

    fun fetchAssetBytesBlocking(
        url: String,
        cookieHeader: String? = null,
        maxBytes: Int = 20 * 1024 * 1024,
    ): ByteArray? =
        runCatching {
            val sameOrigin = isSameOriginAsServer(url)
            val builder = Request.Builder()
                .url(url)
                .get()
            if (sameOrigin && !cookieHeader.isNullOrBlank()) {
                builder.header("Cookie", cookieHeader)
            }
            htmlRevalidateHttpClient.newCall(builder.build()).execute().use { res ->
                if (!res.isSuccessful) return@use null
                val ct = res.header("Content-Type")
                if (!WebAssetCache.isValidAssetContentType(url, ct)) {
                    return@use null
                }
                readBoundedBytes(res.body, maxBytes)
            }
        }.getOrNull()

    suspend fun fetchAssetBytes(url: String, cookieHeader: String? = null): ByteArray? =
        withContext(Dispatchers.IO) {
            fetchAssetBytesBlocking(url, cookieHeader)
        }

    fun fetchImageBytesBlocking(
        url: String,
        cookieHeader: String? = null,
        maxBytes: Int = 15 * 1024 * 1024,
    ): ByteArray? =
        runCatching {
            val sameOrigin = isSameOriginAsServer(url)
            val builder = Request.Builder()
                .url(url)
                .get()
            if (sameOrigin && !cookieHeader.isNullOrBlank()) {
                builder.header("Cookie", cookieHeader)
            }
            val token = authTokenStore.accessToken
            if (sameOrigin && !token.isNullOrBlank()) {
                builder.header("Authorization", "Bearer $token")
            }
            coverHttpClient.newCall(builder.build()).execute().use { res ->
                if (!res.isSuccessful) return@use null
                val ct = res.header("Content-Type")?.lowercase().orEmpty()
                if (!ct.startsWith("image/")) return@use null
                readBoundedBytes(res.body, maxBytes)
            }
        }.getOrNull()

    suspend fun fetchCoverBytes(bookId: String, width: Int = 512): ByteArray? = withContext(Dispatchers.IO) {
        val expectedServerId = resolvedServerId()
        val base = baseUrl() ?: return@withContext null
        val token = authTokenStore.accessToken ?: return@withContext null
        val sizeParam = when {
            width <= 256 -> "small"
            width <= 512 -> "thumb"
            else -> "full"
        }
        val url = "$base/api/books/${enc(bookId)}/cover?size=$sizeParam&w=$width"

        fun callWithToken(t: String): Pair<Int, ByteArray?> {
            val req = Request.Builder().url(url).header("Authorization", "Bearer $t").get().build()
            return httpClient.newCall(req).execute().use { res ->
                if (res.isSuccessful) res.code to res.body.bytes() else res.code to null
            }
        }

        val (code, bytes) = runCatching { callWithToken(token) }.getOrElse { return@withContext null }
        if (code == 401 && refreshTokens(false, token)) {
            if (resolvedServerId() != expectedServerId || !isSameOriginAsServer(url)) {
                return@withContext null
            }
            val newToken = authTokenStore.accessToken ?: return@withContext null
            return@withContext runCatching { callWithToken(newToken).second }.getOrNull()
        }
        bytes
    }
}
