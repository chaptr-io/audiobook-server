package com.audiobookserver.app.data

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

interface TokenStorage {
    var accessToken: String?
    var refreshToken: String?
    var sessionId: String?
    var username: String?
    fun saveTokens(
        accessToken: String,
        refreshToken: String,
        sessionId: String?,
        username: String?,
        role: String? = null,
        serverId: String? = null,
    )
    fun clear()
}

class AuthTokenStore internal constructor(
    private val prefsProvider: () -> SharedPreferences,
    private val activeServerIdProvider: () -> String,
    private val secretKeyProvider: () -> SecretKey,
    private val secretKeyResetter: () -> Unit,
) : TokenStorage {
    constructor(
        context: Context,
        activeServerIdProvider: () -> String = { ServerConfigStore.DEFAULT_SERVER_ID },
    ) : this(
        prefsProvider = { openPrefs(context.applicationContext) },
        activeServerIdProvider = activeServerIdProvider,
        secretKeyProvider = { getOrCreateSecretKey() },
        secretKeyResetter = { resetSecretKey() },
    )

    private val prefs: SharedPreferences by lazy { prefsProvider() }

    fun warmUp() {
        prefs
        runCatching { secretKeyProvider() }
    }

    private fun sanitizeServerId(serverId: String): String =
        ServerRegistryHelper.sanitizeServerId(serverId)

    private fun scopedKey(serverId: String, field: String): String =
        "srv_${sanitizeServerId(serverId)}_$field"

    private fun currentServerId(): String = sanitizeServerId(activeServerIdProvider())

    private val decryptedCache = java.util.concurrent.ConcurrentHashMap<String, Pair<String, String>>()

    private fun readEncrypted(key: String): String? {
        val raw = prefs.getString(key, null) ?: run {
            decryptedCache.remove(key)
            return null
        }
        decryptedCache[key]?.let { (cachedRaw, cachedPlain) ->
            if (cachedRaw == raw) return cachedPlain
        }
        val secretKey = runCatching { secretKeyProvider() }.getOrNull() ?: return null
        val plain = AesGcmTokenCipher.decrypt(secretKey, raw, associatedData = key) ?: return null
        decryptedCache[key] = raw to plain
        return plain
    }

    private fun writeEncrypted(key: String, value: String?) {
        if (value == null) {
            decryptedCache.remove(key)
            prefs.edit().remove(key).apply()
            return
        }
        val encrypted = encryptWithRecovery(key, value) ?: return
        decryptedCache[key] = encrypted to value
        prefs.edit().putString(key, encrypted).apply()
    }

    private val lock = Any()

    private fun isPermanentKeystoreInvalidation(t: Throwable): Boolean {
        var cur: Throwable? = t
        while (cur != null) {
            if (
                cur is android.security.keystore.KeyPermanentlyInvalidatedException ||
                cur is java.security.UnrecoverableKeyException
            ) {
                return true
            }
            cur = cur.cause
        }
        return false
    }

    private fun encryptWithRecovery(key: String, value: String): String? = synchronized(lock) {
        return runCatching {
            AesGcmTokenCipher.encrypt(secretKeyProvider(), value, associatedData = key)
        }.getOrElse { err ->
            if (!isPermanentKeystoreInvalidation(err)) {
                return@synchronized null
            }
            // Recover from permanent Keystore invalidation by resetting the key and clearing stale entries.
                runCatching {
                    secretKeyResetter()
                    decryptedCache.clear()
                    prefs.edit().clear().apply()
                    AesGcmTokenCipher.encrypt(secretKeyProvider(), value, associatedData = key)
                }.getOrNull()
        }
    }

    override var accessToken: String?
        get() = readEncrypted(scopedKey(currentServerId(), KEY_ACCESS_TOKEN))
        set(value) = writeEncrypted(scopedKey(currentServerId(), KEY_ACCESS_TOKEN), value)

    override var refreshToken: String?
        get() = readEncrypted(scopedKey(currentServerId(), KEY_REFRESH_TOKEN))
        set(value) = writeEncrypted(scopedKey(currentServerId(), KEY_REFRESH_TOKEN), value)

    override var sessionId: String?
        get() = readEncrypted(scopedKey(currentServerId(), KEY_SESSION_ID))
        set(value) = writeEncrypted(scopedKey(currentServerId(), KEY_SESSION_ID), value)

    override var username: String?
        get() = usernameForServer(currentServerId())
        set(value) = writeEncrypted(scopedKey(currentServerId(), KEY_USERNAME), value)

    override fun saveTokens(
        accessToken: String,
        refreshToken: String,
        sessionId: String?,
        username: String?,
        role: String?,
        serverId: String?,
    ) {
        val resolvedServerId = serverId?.takeIf { it.isNotBlank() }?.let(::sanitizeServerId)
            ?: currentServerId()
        val entries = buildList {
            add(scopedKey(resolvedServerId, KEY_ACCESS_TOKEN) to accessToken)
            add(scopedKey(resolvedServerId, KEY_REFRESH_TOKEN) to refreshToken)
            if (sessionId != null) add(scopedKey(resolvedServerId, KEY_SESSION_ID) to sessionId)
            if (username != null) add(scopedKey(resolvedServerId, KEY_USERNAME) to username)
            if (role != null) add(scopedKey(resolvedServerId, KEY_ROLE) to role)
        }
        val encrypted = synchronized(lock) {
            runCatching {
                val secretKey = secretKeyProvider()
                entries.map { (k, v) -> k to AesGcmTokenCipher.encrypt(secretKey, v, associatedData = k) }
            }.getOrElse { err ->
                if (!isPermanentKeystoreInvalidation(err)) {
                    return@synchronized null
                }
                runCatching {
                    secretKeyResetter()
                    decryptedCache.clear()
                    prefs.edit().clear().apply()
                    val secretKey = secretKeyProvider()
                    entries.map { (k, v) -> k to AesGcmTokenCipher.encrypt(secretKey, v, associatedData = k) }
                }.getOrNull()
            }
        } ?: return
        val plainByKey = entries.toMap()
        prefs.edit().apply {
            for ((k, v) in encrypted) {
                putString(k, v)
                plainByKey[k]?.let { plain -> decryptedCache[k] = v to plain }
            }
        }.apply()
    }

    override fun clear() {
        clearForServer(currentServerId())
    }

    fun usernameForServer(serverId: String): String? {
        val safeId = sanitizeServerId(serverId)
        return readEncrypted(scopedKey(safeId, KEY_USERNAME))
    }

    fun roleForServer(serverId: String): String? {
        val safeId = sanitizeServerId(serverId)
        return readEncrypted(scopedKey(safeId, KEY_ROLE))
    }

    fun hasTokensForServer(serverId: String): Boolean {
        val safeId = sanitizeServerId(serverId)
        return !readEncrypted(scopedKey(safeId, KEY_ACCESS_TOKEN)).isNullOrBlank() ||
            !readEncrypted(scopedKey(safeId, KEY_REFRESH_TOKEN)).isNullOrBlank()
    }

    fun clearForServer(serverId: String) {
        val safeId = sanitizeServerId(serverId)
        val keys = listOf(
            scopedKey(safeId, KEY_ACCESS_TOKEN),
            scopedKey(safeId, KEY_REFRESH_TOKEN),
            scopedKey(safeId, KEY_SESSION_ID),
            scopedKey(safeId, KEY_USERNAME),
            scopedKey(safeId, KEY_ROLE),
        )
        for (k in keys) {
            decryptedCache.remove(k)
        }
        prefs.edit().apply {
            for (k in keys) remove(k)
        }.apply()
    }

    fun savePendingSsoPkce(verifier: String, startedAtMs: Long) {
        writeEncrypted(KEY_PENDING_SSO_VERIFIER, verifier)
        prefs.edit().putLong(KEY_PENDING_SSO_STARTED_AT_MS, startedAtMs).apply()
    }

    fun consumePendingSsoPkce(): Pair<String, Long>? {
        val verifier = readEncrypted(KEY_PENDING_SSO_VERIFIER)
        val startedAtMs = prefs.getLong(KEY_PENDING_SSO_STARTED_AT_MS, 0L)
        clearPendingSsoPkce()
        return if (!verifier.isNullOrBlank() && startedAtMs > 0L) {
            verifier to startedAtMs
        } else {
            null
        }
    }

    fun clearPendingSsoPkce() {
        writeEncrypted(KEY_PENDING_SSO_VERIFIER, null)
        prefs.edit().remove(KEY_PENDING_SSO_STARTED_AT_MS).apply()
    }

    companion object {
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val KEY_ALIAS = "audiobook_auth_tokens_aes256_gcm_v1"
        private const val LEGACY_PREFS_NAME = "audiobook_auth_tokens"
        private const val PREFS_NAME = "audiobook_auth_tokens_v2"
        private const val KEY_ACCESS_TOKEN = "access_token"
        private const val KEY_REFRESH_TOKEN = "refresh_token"
        private const val KEY_SESSION_ID = "session_id"
        private const val KEY_USERNAME = "username"
        private const val KEY_ROLE = "role"
        private const val KEY_PENDING_SSO_VERIFIER = "pending_sso_code_verifier"
        private const val KEY_PENDING_SSO_STARTED_AT_MS = "pending_sso_started_at_ms"

        private fun openPrefs(context: Context): SharedPreferences {
            // Remove legacy EncryptedSharedPreferences file if present from older installs.
            runCatching { context.deleteSharedPreferences(LEGACY_PREFS_NAME) }
            return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        }

        @Volatile
        private var cachedSecretKey: SecretKey? = null

        @Synchronized
        private fun getOrCreateSecretKey(): SecretKey {
            cachedSecretKey?.let { return it }
            val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
            (keyStore.getKey(KEY_ALIAS, null) as? SecretKey)?.let {
                cachedSecretKey = it
                return it
            }

            val keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
            val spec = KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
            keyGen.init(spec)
            return keyGen.generateKey().also { cachedSecretKey = it }
        }

        @Synchronized
        private fun resetSecretKey() {
            cachedSecretKey = null
            val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
            if (keyStore.containsAlias(KEY_ALIAS)) {
                keyStore.deleteEntry(KEY_ALIAS)
            }
        }
    }
}
