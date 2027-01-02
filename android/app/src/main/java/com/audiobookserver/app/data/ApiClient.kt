package com.audiobookserver.app.data

import com.audiobookserver.app.BuildConfig
import java.io.File
import java.io.IOException
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

class ApiHttpException(
    val statusCode: Int,
    message: String,
) : IOException(message)

class AuthExpiredException(
    message: String,
) : IOException(message)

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

    internal val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    private val authClient = ApiAuthClient(
        serverConfigStore = serverConfigStore,
        authTokenStore = authTokenStore,
        cookieSyncer = cookieSyncer,
        httpClient = httpClient,
        json = json,
        jsonMediaType = jsonMediaType,
        resolvedServerId = ::resolvedServerId,
        baseUrl = ::baseUrl,
        onBeforeCrossUserTokenSave = onBeforeCrossUserTokenSave,
    )
    private val downloadClient = ApiDownloadClient(
        authTokenStore = authTokenStore,
        httpClient = httpClient,
        refreshTokensDetailed = authClient::refreshTokensDetailed,
        resolvedServerId = ::resolvedServerId,
        baseUrl = ::baseUrl,
        isSameOriginAsServer = ::isSameOriginAsServer,
        enc = ::encPath,
    )
    private val webProxyClient = ApiWebProxyClient(
        authTokenStore = authTokenStore,
        httpClient = httpClient,
        refreshTokens = authClient::refreshTokens,
        resolvedServerId = ::resolvedServerId,
        baseUrl = ::baseUrl,
        isSameOriginAsServer = ::isSameOriginAsServer,
        enc = ::enc,
    )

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
    ): TokenRefreshResult = authClient.refreshTokensDetailed(force, failedAccessToken)

    suspend fun refreshTokens(
        force: Boolean = false,
        failedAccessToken: String? = null,
    ): Boolean = authClient.refreshTokens(force, failedAccessToken)

    suspend fun exchangeSsoTicket(
        ticket: String,
        deviceName: String? = null,
        codeVerifier: String? = null,
    ): Result<AuthTokensResponse> = authClient.exchangeSsoTicket(ticket, deviceName, codeVerifier)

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
    ): HtmlFetchResult = webProxyClient.fetchHtmlDocumentDetailed(url, cookieHeader)

    /**
     * Downloads the latest Android APK from `/api/mobile/android/apk` using OkHttp so it honors
     * Bearer auth, automatic 401 refresh, and `network_security_config.xml` user/private CAs.
     */
    suspend fun downloadApkToFile(
        targetFile: File,
        onProgress: ((bytesRead: Long, totalBytes: Long) -> Unit)? = null,
    ): Result<File> = downloadClient.downloadApkToFile(targetFile, onProgress)

    fun fetchAssetBytesBlocking(
        url: String,
        cookieHeader: String? = null,
        maxBytes: Int = 20 * 1024 * 1024,
    ): ByteArray? = webProxyClient.fetchAssetBytesBlocking(url, cookieHeader, maxBytes)

    suspend fun fetchAssetBytes(url: String, cookieHeader: String? = null): ByteArray? = webProxyClient.fetchAssetBytes(url, cookieHeader)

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
    ): ByteArray? = webProxyClient.fetchImageBytesBlocking(url, cookieHeader, maxBytes)

    suspend fun fetchCoverBytes(bookId: String, width: Int = 512): ByteArray? = webProxyClient.fetchCoverBytes(bookId, width)

    suspend fun getBook(bookId: String, versionId: String? = null): BookDetailDto {
        val safeBookId = encPath(bookId)
        val path = if (!versionId.isNullOrBlank()) {
            "/api/books/$safeBookId?versionId=${enc(versionId)}"
        } else {
            "/api/books/$safeBookId"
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

    suspend fun listLibraries(): List<LibrarySummaryDto> = getJson<LibrariesResponse>("/api/libraries").items

    suspend fun listSeries(): List<SeriesSummaryDto> = getJson<SeriesListResponse>("/api/series?compact=true").items

    suspend fun getSeries(seriesId: String): SeriesDetailDto = getJson("/api/series/${encPath(seriesId)}")

    suspend fun getNextInSeries(bookId: String, includeDecimals: Boolean = true): NextInSeriesResponse = getJson("/api/books/${encPath(bookId)}/next-in-series?includeDecimals=${if (includeDecimals) "true" else "false"}")

    suspend fun listAuthors(): List<AuthorSummaryDto> = getJson<AuthorsListResponse>("/api/authors").items

    suspend fun getAuthor(authorId: String): AuthorDetailDto = getJson("/api/authors/${encPath(authorId)}")

    suspend fun upsertProgress(bookId: String, req: UpsertProgressRequest): UpsertProgressResponse = sendJson("PUT", "/api/books/${encPath(bookId)}/progress", req)

    suspend fun getPreferences(): PlayerPreferencesDto = getJson("/api/preferences")

    suspend fun updatePreferences(req: PlayerPreferencesDto): PlayerPreferencesDto = sendJson("PATCH", "/api/preferences", req.toUpdateRequest())

    suspend fun getBookmarks(bookId: String): List<BookmarkDto> = getJson<BookmarksListResponse>("/api/books/${encPath(bookId)}/bookmarks").items

    suspend fun createBookmark(
        bookId: String,
        trackId: String?,
        positionSec: Double,
        title: String?,
        timeSec: Double? = null,
    ): BookmarkDto = sendJson<CreateBookmarkRequest, BookmarkResponse>(
        "POST",
        "/api/books/${encPath(bookId)}/bookmarks",
        CreateBookmarkRequest(
            trackId = trackId?.takeIf { it.isNotBlank() },
            positionSec = positionSec,
            timeSec = timeSec,
            title = title?.trim().orEmpty(),
        ),
    ).bookmark

    suspend fun updateBookmark(bookId: String, bookmarkId: String, title: String): BookmarkDto = sendJson<UpdateBookmarkRequest, BookmarkResponse>(
        "PATCH",
        "/api/books/${encPath(bookId)}/bookmarks/${encPath(bookmarkId)}",
        UpdateBookmarkRequest(title = title),
    ).bookmark

    suspend fun deleteBookmark(bookId: String, bookmarkId: String) {
        executeAuthorized("/api/books/${encPath(bookId)}/bookmarks/${encPath(bookmarkId)}") { url, token ->
            Request.Builder()
                .url(url)
                .header("Authorization", "Bearer $token")
                .delete()
                .build()
        }
    }

    suspend fun getPlaybackHistory(bookId: String): List<PlaybackPositionHistoryEntryDto> = getJson<PlaybackHistoryListResponse>("/api/books/${encPath(bookId)}/playback-history").items

    suspend fun recordPlaybackHistory(
        bookId: String,
        trackId: String?,
        positionSec: Double,
        chapterTitle: String?,
        reason: String,
        createdAt: String? = null,
    ): CreatePlaybackHistoryResponse = sendJson<CreatePlaybackHistoryRequest, CreatePlaybackHistoryResponse>(
        "POST",
        "/api/books/${encPath(bookId)}/playback-history",
        CreatePlaybackHistoryRequest(
            trackId = trackId?.takeIf { it.isNotBlank() },
            positionSec = positionSec.coerceAtLeast(0.0),
            chapterTitle = chapterTitle?.trim()?.takeIf { it.isNotEmpty() },
            reason = reason,
            createdAt = createdAt,
        ),
    )

    suspend fun clearPlaybackHistory(bookId: String) {
        executeAuthorized("/api/books/${encPath(bookId)}/playback-history") { url, token ->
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
        executeAuthorized("/api/stats/sessions/${encPath(req.id)}") { url, token ->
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
    ): Long = downloadClient.downloadTrackToFile(trackId, destFile, expectedSizeBytes, onProgress)

    suspend fun reportPlaybackEvent(req: PlaybackActivityEventRequest): Boolean = sendJson<PlaybackActivityEventRequest, PlaybackActivityEventResponse>(
        "POST",
        "/api/activity/playback-event",
        req,
    ).recorded

    suspend fun putReadingProgress(
        bookId: String,
        ebookId: String,
        req: UpsertReadingProgressRequest,
    ): UpsertReadingProgressResponse = sendJson("PUT", "/api/books/${encPath(bookId)}/ebooks/${encPath(ebookId)}/reading-progress", req)

    suspend fun downloadEbookToFile(
        bookId: String,
        ebookId: String,
        destFile: File,
        expectedSizeBytes: Long = 0L,
        onProgress: (downloadedBytes: Long, totalBytes: Long) -> Unit,
    ): Long = downloadClient.downloadEbookToFile(bookId, ebookId, destFile, expectedSizeBytes, onProgress)

    suspend fun fetchEbookAlignmentBytes(
        bookId: String,
        ebookId: String,
        versionId: String? = null,
    ): ByteArray? = withContext(Dispatchers.IO) {
        val base = baseUrl() ?: return@withContext null
        val query = versionId?.takeIf { it.isNotBlank() }?.let { "?versionId=${enc(it)}" }.orEmpty()
        val url = "$base/api/books/${encPath(bookId)}/ebooks/${encPath(ebookId)}/alignment$query"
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

    private fun encPath(value: String): String = URLEncoder.encode(value, "UTF-8").replace("+", "%20")
}
