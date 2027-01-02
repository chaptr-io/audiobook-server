package com.audiobookserver.app.data

import android.util.Log
import android.webkit.CookieManager
import java.io.IOException
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.MediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

fun interface CookieSyncer {
    fun syncCookies(serverUrl: String, accessToken: String, refreshToken: String)
}

enum class TokenRefreshResult {
    OK,
    UNAUTHORIZED,
    TRANSIENT_ERROR,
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

internal class ApiAuthClient(
    private val serverConfigStore: ServerConfigStore,
    private val authTokenStore: TokenStorage,
    private val cookieSyncer: CookieSyncer,
    private val httpClient: OkHttpClient,
    private val json: Json,
    private val jsonMediaType: MediaType,
    private val resolvedServerId: () -> String?,
    private val baseUrl: () -> String?,
    private val onBeforeCrossUserTokenSave: ((serverId: String) -> Unit)?,
) {
    private val refreshMutex = Mutex()

    @Volatile
    private var lastRefreshTimeMs: Long = 0L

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
            if (t is CancellationException) throw t
            Result.failure(t)
        }
    }
}

internal object SsoPkceHelper {
    private val secureRandom = SecureRandom()
    const val MAX_PENDING_SSO_AGE_MS = 10 * 60 * 1000L

    fun generateVerifier(): String {
        val bytes = ByteArray(32)
        secureRandom.nextBytes(bytes)
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
    }

    fun computeS256Challenge(verifier: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(verifier.toByteArray(Charsets.UTF_8))
        return Base64.getUrlEncoder().withoutPadding().encodeToString(digest)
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
