package com.audiobookserver.app.data

import android.util.Log
import android.webkit.CookieManager
import com.audiobookserver.app.BuildConfig
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.ensureActive
import kotlin.coroutines.coroutineContext

fun interface CookieSyncer {
    fun syncCookies(serverUrl: String, accessToken: String, refreshToken: String)
}

class ApiHttpException(
    val statusCode: Int,
    message: String,
) : IOException(message)

class AuthExpiredException(
    message: String,
) : IOException(message)

enum class TokenRefreshResult {
    OK,
    UNAUTHORIZED,
    TRANSIENT_ERROR,
}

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

internal fun isAccountDisabledErrorBody(contentType: String?, body: String?): Boolean {
    if (contentType.isNullOrBlank() || !contentType.lowercase().contains("application/json")) {
        return false
    }
    if (body.isNullOrBlank()) return false
    return runCatching {
        AppJson.instance.parseToJsonElement(body).jsonObject["code"]?.jsonPrimitive?.content == "account_disabled"
    }.getOrDefault(false)
}

class WebViewCookieSyncer : CookieSyncer {
    private fun targetUrlsFor(serverUrl: String): List<String> {
        val trimmed = serverUrl.trim()
        if (trimmed.startsWith("http://", ignoreCase = true)) {
            val httpsVariant = "https://" + trimmed.substring("http://".length)
            return listOf(trimmed, httpsVariant)
        }
        return listOf(trimmed)
    }

    override fun syncCookies(serverUrl: String, accessToken: String, refreshToken: String) {
        runCatching {
            val cm = CookieManager.getInstance()
            for (url in targetUrlsFor(serverUrl)) {
                val secureAttr = if (url.startsWith("https://", ignoreCase = true)) "; Secure" else ""
                cm.setCookie(
                    url,
                    "access_token=$accessToken; Path=/; HttpOnly; SameSite=Lax$secureAttr",
                )
                cm.setCookie(
                    url,
                    "refresh_token=$refreshToken; Path=/api/auth; HttpOnly; SameSite=Lax$secureAttr",
                )
            }
            cm.flush()
        }
    }

    fun clearCookies(serverUrl: String) {
        runCatching {
            val cm = CookieManager.getInstance()
            for (url in targetUrlsFor(serverUrl)) {
                val secureAttr = if (url.startsWith("https://", ignoreCase = true)) "; Secure" else ""
                cm.setCookie(
                    url,
                    "access_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax$secureAttr",
                )
                cm.setCookie(
                    url,
                    "refresh_token=; Path=/api/auth; Max-Age=0; HttpOnly; SameSite=Lax$secureAttr",
                )
                cm.setCookie(
                    url,
                    "ab_saved_accounts=; Path=/api/auth; Max-Age=0; HttpOnly; SameSite=Lax$secureAttr",
                )
            }
            cm.flush()
        }
    }
}

class ApiClient(
    private val serverConfigStore: ServerConfigStore,
    private val authTokenStore: TokenStorage,
    private val cookieSyncer: CookieSyncer = WebViewCookieSyncer(),
    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .callTimeout(45, TimeUnit.SECONDS)
        .followSslRedirects(false)
        .addInterceptor { chain ->
            val original = chain.request()
            val builder = original.newBuilder()
                .header("X-App-Version", BuildConfig.VERSION_NAME)
            if (original.header("User-Agent") == null) {
                builder.header("User-Agent", "AudiobookServerAndroid/${BuildConfig.VERSION_NAME}")
            }
            chain.proceed(builder.build())
        }
        .build(),
    private val overrideBaseUrl: String? = null,
    private val fixedServerId: String? = null,
    private val onBeforeCrossUserTokenSave: ((serverId: String) -> Unit)? = null,
) {
    internal val sharedHttpClient: OkHttpClient
        get() = httpClient

    private val downloadHttpClient: OkHttpClient = httpClient.newBuilder()
        .callTimeout(0, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()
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
            okhttp3.Dispatcher().apply {
                maxRequests = 16
                maxRequestsPerHost = 4
            }
        )
        .build()
    internal val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()
    private val refreshMutex = Mutex()
    private var lastRefreshTimeMs: Long = 0L

    private fun resolvedServerId(): String? = fixedServerId ?: serverConfigStore.activeServerId

    fun baseUrl(): String? = (overrideBaseUrl ?: serverConfigStore.serverUrl)?.takeIf { it.isNotBlank() }

    fun currentAccessToken(): String? = authTokenStore.accessToken

    suspend fun checkHealth(rawUrl: String): Result<String> = withContext(Dispatchers.IO) {
        val normalized = ServerConfigStore.normalizeUrl(rawUrl)
        if (normalized.isBlank()) {
            return@withContext Result.failure(IllegalArgumentException("Please enter a server URL"))
        }
        runCatching {
            val req = Request.Builder()
                .url("$normalized/health")
                .get()
                .build()
            var effectiveUrl = normalized
            var upgradedProbeUrl: String? = null
            httpClient.newCall(req).execute().use { res ->
                if (res.isRedirect) {
                    val upgradedOrigin = resolveSameHostHttpsUpgrade(
                        "$normalized/health",
                        res.header("Location"),
                    )
                    if (upgradedOrigin != null) {
                        upgradedProbeUrl = upgradedOrigin
                    } else {
                        throw IOException("Server returned HTTP ${res.code}")
                    }
                } else if (!res.isSuccessful) {
                    throw IOException("Server returned HTTP ${res.code}")
                }
            }
            if (upgradedProbeUrl != null) {
                val httpsReq = Request.Builder()
                    .url("$upgradedProbeUrl/health")
                    .get()
                    .build()
                httpClient.newCall(httpsReq).execute().use { httpsRes ->
                    if (!httpsRes.isSuccessful) {
                        throw IOException("Server returned HTTP ${httpsRes.code}")
                    }
                    effectiveUrl = upgradedProbeUrl
                }
            }
            effectiveUrl
        }
    }

    suspend fun refreshTokensDetailed(
        force: Boolean = false,
        failedAccessToken: String? = null,
    ): TokenRefreshResult = withContext(Dispatchers.IO) {
        val serverIdBeforeLock = resolvedServerId()
        val tokenBeforeLock = authTokenStore.refreshToken
        refreshMutex.withLock {
            val expectedServerId = resolvedServerId()
            if (expectedServerId != serverIdBeforeLock) {
                return@withLock TokenRefreshResult.TRANSIENT_ERROR
            }
            val base = baseUrl() ?: return@withLock TokenRefreshResult.TRANSIENT_ERROR
            val currentRefresh = authTokenStore.refreshToken
                ?: return@withLock TokenRefreshResult.UNAUTHORIZED

            // Another coroutine already rotated the tokens while we waited on the mutex
            val currentAccess = authTokenStore.accessToken
            if (!force && failedAccessToken != null && !currentAccess.isNullOrBlank() &&
                currentAccess != failedAccessToken
            ) {
                return@withLock TokenRefreshResult.OK
            }
            if (!force && tokenBeforeLock != null && currentRefresh != tokenBeforeLock &&
                (System.currentTimeMillis() - lastRefreshTimeMs) < 15_000L
            ) {
                return@withLock TokenRefreshResult.OK
            }

            val bodyJson = json.encodeToString(RefreshRequest(refreshToken = currentRefresh, setCookies = false))
            val req = Request.Builder()
                .url("$base/api/auth/refresh")
                .post(bodyJson.toRequestBody(jsonMediaType))
                .build()

            val result: Pair<TokenRefreshResult, AuthTokensResponse?> = try {
                httpClient.newCall(req).execute().use { res ->
                    when {
                        res.code == 401 -> TokenRefreshResult.UNAUTHORIZED to null
                        res.code == 403 -> {
                            // Only treat 403 as permanent auth expiry when our API explicitly reports
                            // code="account_disabled"; proxy/WAF/CSRF 403 must stay transient so
                            // offline tokens and downloads are preserved.
                            val bodyStr = runCatching { res.body.string() }.getOrNull()
                            val contentType = res.header("Content-Type") ?: res.body.contentType()?.toString()
                            if (isAccountDisabledErrorBody(contentType, bodyStr)) {
                                TokenRefreshResult.UNAUTHORIZED to null
                            } else {
                                TokenRefreshResult.TRANSIENT_ERROR to null
                            }
                        }
                        !res.isSuccessful -> TokenRefreshResult.TRANSIENT_ERROR to null
                        else -> {
                            val body = res.body.string()
                            val parsed = runCatching {
                                json.decodeFromString<AuthTokensResponse>(body)
                            }.getOrNull()
                            if (parsed == null) {
                                TokenRefreshResult.TRANSIENT_ERROR to null
                            } else {
                                TokenRefreshResult.OK to parsed
                            }
                        }
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                Log.w("ApiClient", "Token refresh failed with transient error", e)
                TokenRefreshResult.TRANSIENT_ERROR to null
            }

            val parsed = result.second ?: return@withLock result.first

            // Guard against server switches or logout occurring while refresh was in flight.
            if (resolvedServerId() != expectedServerId) {
                Log.w("ApiClient", "Aborting token refresh save: active server changed mid-flight")
                return@withLock TokenRefreshResult.TRANSIENT_ERROR
            }
            if (authTokenStore.refreshToken != currentRefresh) {
                Log.w("ApiClient", "Aborting token refresh save: refresh token changed or cleared mid-flight")
                return@withLock TokenRefreshResult.UNAUTHORIZED
            }

            authTokenStore.saveTokens(
                accessToken = parsed.accessToken,
                refreshToken = parsed.refreshToken,
                sessionId = parsed.sessionId,
                username = parsed.user.username,
                role = parsed.user.role,
                serverId = expectedServerId,
            )
            lastRefreshTimeMs = System.currentTimeMillis()
            cookieSyncer.syncCookies(base, parsed.accessToken, parsed.refreshToken)
            TokenRefreshResult.OK
        }
    }

    suspend fun refreshTokens(
        force: Boolean = false,
        failedAccessToken: String? = null,
    ): Boolean = refreshTokensDetailed(force, failedAccessToken) == TokenRefreshResult.OK

    suspend fun exchangeSsoTicket(
        ticket: String,
        deviceName: String? = null,
        codeVerifier: String? = null,
    ): Result<AuthTokensResponse> = withContext(Dispatchers.IO) {
        val expectedServerId = resolvedServerId()
        val base = baseUrl() ?: return@withContext Result.failure(IOException("No server configured"))
        val bodyJson = json.encodeToString(
            SsoExchangeRequest(
                ticket = ticket,
                deviceName = deviceName,
                setCookies = false,
                codeVerifier = codeVerifier,
            )
        )
        val req = Request.Builder()
            .url("$base/api/auth/sso/exchange")
            .post(bodyJson.toRequestBody(jsonMediaType))
            .build()

        try {
            httpClient.newCall(req).execute().use { res ->
                val body = res.body.string()
                if (!res.isSuccessful) {
                    return@withContext Result.failure(
                        ApiHttpException(res.code, "SSO exchange failed (${res.code})")
                    )
                }
                val parsed = json.decodeFromString<AuthTokensResponse>(body)
                if (resolvedServerId() != expectedServerId) {
                    Log.w("ApiClient", "Aborting SSO token save: active server changed mid-flight")
                    return@withContext Result.failure(
                        IOException("Active server changed during SSO exchange")
                    )
                }
                val targetServerId = expectedServerId?.takeIf { it.isNotBlank() }
                    ?: ServerConfigStore.DEFAULT_SERVER_ID
                val priorAuthUsername = authTokenStore.username
                val userChanged = serverConfigStore.reconcileSignedInUsername(
                    serverId = targetServerId,
                    nextUsername = parsed.user.username,
                    fallbackPreviousUsername = priorAuthUsername,
                )
                if (userChanged) {
                    onBeforeCrossUserTokenSave?.invoke(targetServerId)
                }
                authTokenStore.saveTokens(
                    accessToken = parsed.accessToken,
                    refreshToken = parsed.refreshToken,
                    sessionId = parsed.sessionId,
                    username = parsed.user.username,
                    role = parsed.user.role,
                    serverId = expectedServerId,
                )
                lastRefreshTimeMs = System.currentTimeMillis()
                cookieSyncer.syncCookies(base, parsed.accessToken, parsed.refreshToken)
                Result.success(parsed)
            }
        } catch (t: Throwable) {
            if (t is kotlinx.coroutines.CancellationException) throw t
            Result.failure(t)
        }
    }

    private suspend inline fun <reified T> getJson(path: String): T {
        val body = executeAuthorized(path) { url, token ->
            Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .get()
                .build()
        }
        return json.decodeFromString(body)
    }

    private suspend inline fun <reified Req, reified Res> sendJson(
        method: String,
        path: String,
        payload: Req,
    ): Res {
        val payloadStr = json.encodeToString(payload)
        val body = executeAuthorized(path) { url, token ->
            Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .method(method, payloadStr.toRequestBody(jsonMediaType))
                .build()
        }
        return json.decodeFromString(body)
    }

    private suspend fun executeAuthorized(
        path: String,
        buildRequest: (url: String, accessToken: String) -> Request,
    ): String = withContext(Dispatchers.IO) {
        val expectedServerId = resolvedServerId()
        val base = baseUrl() ?: throw IOException("Server URL not configured")
        val token = authTokenStore.accessToken ?: throw AuthExpiredException("Not authenticated")
        val url = "$base$path"

        httpClient.newCall(buildRequest(url, token)).execute().use { res ->
            if (res.code == 401) {
                res.close()
                when (refreshTokensDetailed(force = false, failedAccessToken = token)) {
                    TokenRefreshResult.OK -> Unit
                    TokenRefreshResult.UNAUTHORIZED -> throw AuthExpiredException("Authentication expired")
                    TokenRefreshResult.TRANSIENT_ERROR -> throw IOException("Temporary token refresh failure")
                }
                if (resolvedServerId() != expectedServerId || !isSameOriginAsServer(url)) {
                    throw IOException("Active server changed during request")
                }
                val newToken = authTokenStore.accessToken ?: throw AuthExpiredException("Authentication expired")
                httpClient.newCall(buildRequest(url, newToken)).execute().use { retryRes ->
                    if (retryRes.code == 401) {
                        throw AuthExpiredException("Authentication rejected (HTTP ${retryRes.code})")
                    }
                    if (!retryRes.isSuccessful) {
                        throw ApiHttpException(retryRes.code, "HTTP ${retryRes.code}")
                    }
                    return@withContext retryRes.body.string()
                }
            }
            if (!res.isSuccessful) {
                throw ApiHttpException(res.code, "HTTP ${res.code}")
            }
            return@withContext res.body.string()
        }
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

    suspend fun fetchHtmlDocument(url: String, cookieHeader: String? = null): ByteArray? =
        (fetchHtmlDocumentDetailed(url, cookieHeader) as? HtmlFetchResult.Ok)?.bytes

    /**
     * Downloads the latest Android APK from `/api/mobile/android/apk` using OkHttp so it honors
     * Bearer auth, automatic 401 refresh, and `network_security_config.xml` user/private CAs.
     */
    suspend fun downloadApkToFile(
        targetFile: File,
        onProgress: ((bytesRead: Long, totalBytes: Long) -> Unit)? = null,
    ): Result<File> = withContext(Dispatchers.IO) {
        runCatching {
            val expectedServerId = resolvedServerId()
            val base = baseUrl() ?: throw IOException("Server URL not configured")
            val apkUrl = "$base/api/mobile/android/apk"
            targetFile.parentFile?.mkdirs()
            val tmpFile = File(targetFile.parentFile, "${targetFile.name}.tmp")

            suspend fun executeAttempt(accessToken: String?): Int {
                val reqBuilder = Request.Builder().url(apkUrl).get()
                if (!accessToken.isNullOrBlank()) {
                    reqBuilder.header("Authorization", "Bearer $accessToken")
                }
                downloadHttpClient.newCall(reqBuilder.build()).execute().use { res ->
                    if (res.code == 401) return 401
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
                    return res.code
                }
            }

            try {
                val initialToken = authTokenStore.accessToken
                var code = executeAttempt(initialToken)
                if (code == 401) {
                    when (refreshTokensDetailed(force = false, failedAccessToken = initialToken)) {
                        TokenRefreshResult.OK -> {
                            if (resolvedServerId() != expectedServerId || !isSameOriginAsServer(apkUrl)) {
                                throw IOException("Active server changed during APK download")
                            }
                            code = executeAttempt(authTokenStore.accessToken)
                            if (code == 401) {
                                throw AuthExpiredException("Authentication expired")
                            }
                        }
                        TokenRefreshResult.UNAUTHORIZED -> throw AuthExpiredException("Authentication expired")
                        TokenRefreshResult.TRANSIENT_ERROR -> throw IOException("Temporary token refresh failure")
                    }
                }
                if (targetFile.exists()) targetFile.delete()
                if (!tmpFile.renameTo(targetFile)) {
                    tmpFile.copyTo(targetFile, overwrite = true)
                    tmpFile.delete()
                }
                targetFile
            } catch (e: Throwable) {
                tmpFile.delete()
                throw e
            }
        }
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
                if (!com.audiobookserver.app.ui.WebAssetCache.isValidAssetContentType(url, ct)) {
                    return@use null
                }
                val contentLength = res.body.contentLength()
                if (contentLength > maxBytes) return@use null
                val out = java.io.ByteArrayOutputStream(
                    if (contentLength in 1..maxBytes) contentLength.toInt() else 16 * 1024,
                )
                val buf = ByteArray(16 * 1024)
                var total = 0
                res.body.byteStream().use { stream ->
                    while (true) {
                        val read = stream.read(buf)
                        if (read <= 0) break
                        total += read
                        if (total > maxBytes) return@use null
                        out.write(buf, 0, read)
                    }
                }
                out.toByteArray().takeIf { it.isNotEmpty() }
            }
        }.getOrNull()

    suspend fun fetchAssetBytes(url: String, cookieHeader: String? = null): ByteArray? =
        withContext(Dispatchers.IO) {
            fetchAssetBytesBlocking(url, cookieHeader)
        }

    internal fun isSameOriginAsServer(url: String): Boolean {
        val target = url.toHttpUrlOrNull() ?: return false
        val expected = baseUrl()?.toHttpUrlOrNull() ?: return false
        if (!target.host.equals(expected.host, ignoreCase = true)) return false
        if (target.scheme.equals(expected.scheme, ignoreCase = true) && target.port == expected.port) {
            return true
        }
        return expected.scheme.equals("http", ignoreCase = true) &&
            expected.port == 80 &&
            target.scheme.equals("https", ignoreCase = true) &&
            target.port == 443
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
                val contentLength = res.body.contentLength()
                if (contentLength > maxBytes) return@use null
                val out = java.io.ByteArrayOutputStream(
                    if (contentLength in 1..maxBytes) contentLength.toInt() else 16 * 1024
                )
                val buf = ByteArray(16 * 1024)
                var total = 0
                res.body.byteStream().use { stream ->
                    while (true) {
                        val read = stream.read(buf)
                        if (read <= 0) break
                        total += read
                        if (total > maxBytes) return@use null
                        out.write(buf, 0, read)
                    }
                }
                if (total <= 0) null else out.toByteArray()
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
        if (code == 401 && refreshTokens(force = false, failedAccessToken = token)) {
            if (resolvedServerId() != expectedServerId || !isSameOriginAsServer(url)) {
                return@withContext null
            }
            val newToken = authTokenStore.accessToken ?: return@withContext null
            return@withContext runCatching { callWithToken(newToken).second }.getOrNull()
        }
        bytes
    }

    suspend fun getBook(bookId: String, versionId: String? = null): BookDetailDto {
        val path = if (!versionId.isNullOrBlank()) {
            "/api/books/$bookId?versionId=${enc(versionId)}"
        } else {
            "/api/books/$bookId"
        }
        return getJson(path)
    }

    suspend fun listBooks(
        libraryId: String? = null,
        search: String? = null,
        sort: String? = null,
        limit: Int = 100,
        offset: Int = 0,
        inProgress: Boolean? = null,
        compact: Boolean = false,
        includeOrgStatus: Boolean = true,
        format: String? = null,
    ): BooksPageResponse {
        val params = mutableListOf("limit=$limit", "offset=$offset")
        if (!libraryId.isNullOrBlank()) params.add("libraryId=${enc(libraryId)}")
        if (!search.isNullOrBlank()) params.add("search=${enc(search)}")
        if (!sort.isNullOrBlank()) params.add("sort=${enc(sort)}")
        if (inProgress == true) params.add("inProgress=true")
        if (compact) params.add("compact=true")
        if (!includeOrgStatus) params.add("includeOrgStatus=false")
        if (!format.isNullOrBlank()) params.add("format=${enc(format)}")
        return getJson("/api/books?${params.joinToString("&")}")
    }

    suspend fun listLibraries(): List<LibrarySummaryDto> =
        getJson<LibrariesResponse>("/api/libraries").items

    suspend fun listSeries(): List<SeriesSummaryDto> =
        getJson<SeriesListResponse>("/api/series?compact=true").items

    suspend fun getSeries(seriesId: String): SeriesDetailDto =
        getJson("/api/series/$seriesId")

    suspend fun getNextInSeries(bookId: String, includeDecimals: Boolean = true): NextInSeriesResponse =
        getJson("/api/books/$bookId/next-in-series?includeDecimals=${if (includeDecimals) "true" else "false"}")

    suspend fun listAuthors(): List<AuthorSummaryDto> =
        getJson<AuthorsListResponse>("/api/authors").items

    suspend fun getAuthor(authorId: String): AuthorDetailDto =
        getJson("/api/authors/$authorId")

    suspend fun upsertProgress(bookId: String, req: UpsertProgressRequest): UpsertProgressResponse =
        sendJson("PUT", "/api/books/$bookId/progress", req)

    suspend fun getPreferences(): PlayerPreferencesDto = getJson("/api/preferences")

    suspend fun updatePreferences(req: PlayerPreferencesDto): PlayerPreferencesDto =
        sendJson("PATCH", "/api/preferences", req.toUpdateRequest())

    suspend fun getBookmarks(bookId: String): List<BookmarkDto> =
        getJson<BookmarksListResponse>("/api/books/$bookId/bookmarks").items

    suspend fun createBookmark(
        bookId: String,
        trackId: String?,
        positionSec: Double,
        title: String?,
        timeSec: Double? = null,
    ): BookmarkDto = sendJson<CreateBookmarkRequest, BookmarkResponse>(
        "POST",
        "/api/books/$bookId/bookmarks",
        CreateBookmarkRequest(
            trackId = trackId?.takeIf { it.isNotBlank() },
            positionSec = positionSec,
            timeSec = timeSec,
            title = title?.trim().orEmpty(),
        ),
    ).bookmark

    suspend fun updateBookmark(bookId: String, bookmarkId: String, title: String): BookmarkDto =
        sendJson<UpdateBookmarkRequest, BookmarkResponse>(
            "PATCH",
            "/api/books/$bookId/bookmarks/$bookmarkId",
            UpdateBookmarkRequest(title = title),
        ).bookmark

    suspend fun deleteBookmark(bookId: String, bookmarkId: String) {
        executeAuthorized("/api/books/$bookId/bookmarks/$bookmarkId") { url, token ->
            Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .delete()
                .build()
        }
    }

    suspend fun getPlaybackHistory(bookId: String): List<PlaybackPositionHistoryEntryDto> =
        getJson<PlaybackHistoryListResponse>("/api/books/$bookId/playback-history").items

    suspend fun recordPlaybackHistory(
        bookId: String,
        trackId: String?,
        positionSec: Double,
        chapterTitle: String?,
        reason: String,
        createdAt: String? = null,
    ): CreatePlaybackHistoryResponse = sendJson<CreatePlaybackHistoryRequest, CreatePlaybackHistoryResponse>(
        "POST",
        "/api/books/$bookId/playback-history",
        CreatePlaybackHistoryRequest(
            trackId = trackId?.takeIf { it.isNotBlank() },
            positionSec = positionSec.coerceAtLeast(0.0),
            chapterTitle = chapterTitle?.trim()?.takeIf { it.isNotEmpty() },
            reason = reason,
            createdAt = createdAt,
        ),
    )

    suspend fun clearPlaybackHistory(bookId: String) {
        executeAuthorized("/api/books/$bookId/playback-history") { url, token ->
            Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .delete()
                .build()
        }
    }

    suspend fun putListeningSession(req: ListeningSessionRequest) {
        val body = UpsertListeningSessionBody(
            bookId = req.bookId,
            startedAt = req.startedAt,
            endedAt = req.endedAt,
            timeListeningSec = req.durationSec,
            startPositionSec = req.startPositionSec,
            endPositionSec = req.endPositionSec,
            playbackRate = req.playbackRate,
        )
        val payloadStr = json.encodeToString(body)
        executeAuthorized("/api/stats/sessions/${req.id}") { url, token ->
            Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .put(payloadStr.toRequestBody(jsonMediaType))
                .build()
        }
    }

    suspend fun downloadTrackToFile(
        trackId: String,
        destFile: File,
        expectedSizeBytes: Long = 0L,
        onProgress: (downloadedBytes: Long, totalBytes: Long) -> Unit,
    ): Long = withContext(Dispatchers.IO) {
        val expectedServerId = resolvedServerId()
        val base = baseUrl() ?: throw IOException("Server URL not configured")
        val url = "$base/api/tracks/$trackId/download"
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

        fun buildCall(token: String, rangeStart: Long, ifRangeEtag: String?): Pair<okhttp3.Call, okhttp3.Response> {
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
            val call = downloadHttpClient.newCall(builder.build())
            val cancelHandle = coroutineContext[Job]?.invokeOnCompletion { cause ->
                if (cause is CancellationException) {
                    call.cancel()
                }
            }
            return try {
                call to call.execute()
            } catch (err: Throwable) {
                cancelHandle?.dispose()
                throw err
            }.also {
                // Keep call cancellable while reading body; caller disposes via activeCancelHandle.
                cancelHandle?.dispose()
            }
        }

        var token = authTokenStore.accessToken ?: throw AuthExpiredException("Not authenticated")
        var activeCallAndRes = buildCall(token, existingBytes, existingEtag)
        if (activeCallAndRes.second.code == 401) {
            activeCallAndRes.second.close()
            when (refreshTokensDetailed(force = false, failedAccessToken = token)) {
                TokenRefreshResult.OK -> Unit
                TokenRefreshResult.UNAUTHORIZED -> throw AuthExpiredException("Authentication expired")
                TokenRefreshResult.TRANSIENT_ERROR -> throw IOException("Temporary token refresh failure")
            }
            if (resolvedServerId() != expectedServerId || !isSameOriginAsServer(url)) {
                throw IOException("Active server changed during track download")
            }
            token = authTokenStore.accessToken ?: throw AuthExpiredException("Authentication expired")
            activeCallAndRes = buildCall(token, existingBytes, existingEtag)
        }

        if (activeCallAndRes.second.code == 416) {
            activeCallAndRes.second.close()
            clearPartFiles()
            activeCallAndRes = buildCall(token, 0L, null)
        }

        // Verify Content-Range total size on partial resume; if the server file changed, restart clean.
        if (activeCallAndRes.second.code == 206 && existingBytes > 0L) {
            val contentRange = activeCallAndRes.second.header("Content-Range")
            val rangeTotal = contentRange?.substringAfter('/', "")?.trim()?.toLongOrNull()
            val contentLenHeader = activeCallAndRes.second.body.contentLength()
            val rangeMatches =
                rangeTotal != null &&
                    (contentLenHeader <= 0L || existingBytes + contentLenHeader == rangeTotal) &&
                    (expectedSizeBytes <= 0L || rangeTotal == expectedSizeBytes)
            if (!rangeMatches) {
                activeCallAndRes.second.close()
                clearPartFiles()
                activeCallAndRes = buildCall(token, 0L, null)
            }
        }

        val activeCall = activeCallAndRes.first
        val streamCancelHandle = coroutineContext[Job]?.invokeOnCompletion { cause ->
            if (cause is CancellationException) {
                activeCall.cancel()
            }
        }
        try {
            activeCallAndRes.second.use { res ->
                if (!res.isSuccessful) {
                    throw ApiHttpException(res.code, "Download failed with HTTP ${res.code}")
                }
                val isAppend = res.code == 206 && existingBytes > 0L
                if (!isAppend && (partFile.exists() || etagFile.exists())) {
                    clearPartFiles()
                }
                val responseEtag = res.header("ETag")?.trim()?.takeIf { it.isNotEmpty() }
                if (responseEtag != null) {
                    try {
                        etagFile.writeText(responseEtag)
                    } catch (_: Throwable) {
                        // Best-effort ETag sidecar persistence
                    }
                }

                val body = res.body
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

                if (destFile.exists()) {
                    destFile.delete()
                }
                if (!partFile.renameTo(destFile)) {
                    partFile.copyTo(destFile, overwrite = true)
                    partFile.delete()
                }
                etagFile.delete()
                written
            }
        } finally {
            streamCancelHandle?.dispose()
        }
    }

    suspend fun reportPlaybackEvent(req: PlaybackActivityEventRequest): Boolean =
        sendJson<PlaybackActivityEventRequest, PlaybackActivityEventResponse>(
            "POST",
            "/api/activity/playback-event",
            req,
        ).recorded

    suspend fun putReadingProgress(
        bookId: String,
        ebookId: String,
        req: UpsertReadingProgressRequest,
    ): UpsertReadingProgressResponse =
        sendJson("PUT", "/api/books/${enc(bookId)}/ebooks/${enc(ebookId)}/reading-progress", req)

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

        fun executeCall(token: String): okhttp3.Response {
            val req = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .get()
                .build()
            return downloadHttpClient.newCall(req).execute()
        }

        var token = authTokenStore.accessToken ?: throw AuthExpiredException("Not authenticated")
        var res = executeCall(token)
        if (res.code == 401) {
            res.close()
            when (refreshTokensDetailed(force = false, failedAccessToken = token)) {
                TokenRefreshResult.OK -> Unit
                TokenRefreshResult.UNAUTHORIZED -> throw AuthExpiredException("Authentication expired")
                TokenRefreshResult.TRANSIENT_ERROR -> throw IOException("Temporary token refresh failure")
            }
            token = authTokenStore.accessToken ?: throw AuthExpiredException("Authentication expired")
            res = executeCall(token)
        }

        res.use { response ->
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
                            val read = input.read(buffer)
                            if (read <= 0) break
                            output.write(buffer, 0, read)
                            written += read
                            onProgress(written, maxOf(contentLength, written))
                        }
                        output.flush()
                    }
                }
                if (destFile.exists()) destFile.delete()
                if (!tmpFile.renameTo(destFile)) {
                    tmpFile.copyTo(destFile, overwrite = true)
                    tmpFile.delete()
                }
                written
            } catch (err: Throwable) {
                tmpFile.delete()
                throw err
            }
        }
    }

    suspend fun fetchEbookAlignmentBytes(
        bookId: String,
        ebookId: String,
        versionId: String? = null,
    ): ByteArray? = withContext(Dispatchers.IO) {
        val base = baseUrl() ?: return@withContext null
        val query = versionId?.takeIf { it.isNotBlank() }?.let { "?versionId=${enc(it)}" }.orEmpty()
        val url = "$base/api/books/${enc(bookId)}/ebooks/${enc(ebookId)}/alignment$query"
        fun executeCall(token: String): okhttp3.Response {
            val req = Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .get()
                .build()
            return httpClient.newCall(req).execute()
        }
        runCatching {
            var token = authTokenStore.accessToken ?: return@runCatching null
            var res = executeCall(token)
            if (res.code == 401) {
                res.close()
                if (refreshTokensDetailed(force = false, failedAccessToken = token) != TokenRefreshResult.OK) {
                    return@runCatching null
                }
                token = authTokenStore.accessToken ?: return@runCatching null
                res = executeCall(token)
            }
            res.use { response ->
                if (!response.isSuccessful) return@use null
                response.body.bytes().takeIf { it.isNotEmpty() }
            }
        }.getOrNull()
    }

    private fun enc(value: String): String = URLEncoder.encode(value, "UTF-8")
}

internal object SsoPkceHelper {
    private val secureRandom = java.security.SecureRandom()
    const val MAX_PENDING_SSO_AGE_MS = 10 * 60 * 1000L

    fun generateVerifier(): String {
        val bytes = ByteArray(32)
        secureRandom.nextBytes(bytes)
        return java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
    }

    fun computeS256Challenge(verifier: String): String {
        val digest = java.security.MessageDigest.getInstance("SHA-256")
            .digest(verifier.toByteArray(Charsets.UTF_8))
        return java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(digest)
    }

    fun isPendingSsoValid(
        verifier: String?,
        startedAtMs: Long,
        nowMs: Long = System.currentTimeMillis(),
    ): Boolean {
        if (verifier.isNullOrBlank() || startedAtMs <= 0L) return false
        val ageMs = nowMs - startedAtMs
        return ageMs in 0L..MAX_PENDING_SSO_AGE_MS
    }
}
