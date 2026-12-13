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
    )
    fun clear()
}

class AuthTokenStore(
    context: Context,
    private val activeServerIdProvider: () -> String = { ServerConfigStore.DEFAULT_SERVER_ID },
) : TokenStorage {
    private val appContext = context.applicationContext
    private val prefs: SharedPreferences by lazy { openPrefs(appContext) }

    fun warmUp() {
        prefs
        runCatching { getOrCreateSecretKey() }
    }

    private fun sanitizeServerId(serverId: String): String =
        ServerRegistryHelper.sanitizeServerId(serverId)

    private fun scopedKey(serverId: String, field: String): String =
        "srv_${sanitizeServerId(serverId)}_$field"

    private fun currentServerId(): String = sanitizeServerId(activeServerIdProvider())

    private fun readEncrypted(key: String): String? {
        val raw = prefs.getString(key, null) ?: return null
        val secretKey = runCatching { getOrCreateSecretKey() }.getOrNull() ?: return null
        return AesGcmTokenCipher.decrypt(secretKey, raw, associatedData = key)
    }

    private fun writeEncrypted(key: String, value: String?) {
        if (value == null) {
            prefs.edit().remove(key).apply()
            return
        }
        val encrypted = encryptWithRecovery(key, value) ?: return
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
            AesGcmTokenCipher.encrypt(getOrCreateSecretKey(), value, associatedData = key)
        }.getOrElse { err ->
            if (!isPermanentKeystoreInvalidation(err)) {
                return@synchronized null
            }
            // Recover from permanent Keystore invalidation by resetting the key and clearing stale entries.
            runCatching {
                resetSecretKey()
                prefs.edit().clear().apply()
                AesGcmTokenCipher.encrypt(getOrCreateSecretKey(), value, associatedData = key)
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
    ) {
        val serverId = currentServerId()
        val entries = buildList {
            add(scopedKey(serverId, KEY_ACCESS_TOKEN) to accessToken)
            add(scopedKey(serverId, KEY_REFRESH_TOKEN) to refreshToken)
            if (sessionId != null) add(scopedKey(serverId, KEY_SESSION_ID) to sessionId)
            if (username != null) add(scopedKey(serverId, KEY_USERNAME) to username)
            if (role != null) add(scopedKey(serverId, KEY_ROLE) to role)
        }
        val encrypted = synchronized(lock) {
            runCatching {
                val secretKey = getOrCreateSecretKey()
                entries.map { (k, v) -> k to AesGcmTokenCipher.encrypt(secretKey, v, associatedData = k) }
            }.getOrElse { err ->
                if (!isPermanentKeystoreInvalidation(err)) {
                    return@synchronized null
                }
                runCatching {
                    resetSecretKey()
                    prefs.edit().clear().apply()
                    val secretKey = getOrCreateSecretKey()
                    entries.map { (k, v) -> k to AesGcmTokenCipher.encrypt(secretKey, v, associatedData = k) }
                }.getOrNull()
            }
        } ?: return
        prefs.edit().apply {
            for ((k, v) in encrypted) {
                putString(k, v)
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
        prefs.edit()
            .remove(scopedKey(safeId, KEY_ACCESS_TOKEN))
            .remove(scopedKey(safeId, KEY_REFRESH_TOKEN))
            .remove(scopedKey(safeId, KEY_SESSION_ID))
            .remove(scopedKey(safeId, KEY_USERNAME))
            .remove(scopedKey(safeId, KEY_ROLE))
            .apply()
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

        private fun openPrefs(context: Context): SharedPreferences {
            // Remove legacy EncryptedSharedPreferences file if present from older installs.
            runCatching { context.deleteSharedPreferences(LEGACY_PREFS_NAME) }
            return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        }

        @Synchronized
        private fun getOrCreateSecretKey(): SecretKey {
            val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
            (keyStore.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }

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
            return keyGen.generateKey()
        }

        @Synchronized
        private fun resetSecretKey() {
            val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
            if (keyStore.containsAlias(KEY_ALIAS)) {
                keyStore.deleteEntry(KEY_ALIAS)
            }
        }
    }
}
