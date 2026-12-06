package com.audiobookserver.app.data

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

interface TokenStorage {
    var accessToken: String?
    var refreshToken: String?
    var sessionId: String?
    var username: String?
    fun saveTokens(accessToken: String, refreshToken: String, sessionId: String?, username: String?)
    fun clear()
}

class AuthTokenStore(
    context: Context,
    private val activeServerIdProvider: () -> String = { ServerConfigStore.DEFAULT_SERVER_ID },
) : TokenStorage {
    private val appContext = context.applicationContext
    private val prefs: SharedPreferences by lazy { createPrefs(appContext) }

    fun warmUp() {
        prefs
    }

    private fun sanitizeServerId(serverId: String): String =
        ServerRegistryHelper.sanitizeServerId(serverId)

    private fun scopedKey(serverId: String, field: String): String =
        "srv_${sanitizeServerId(serverId)}_$field"

    private fun currentServerId(): String = sanitizeServerId(activeServerIdProvider())

    override var accessToken: String?
        get() = prefs.getString(scopedKey(currentServerId(), KEY_ACCESS_TOKEN), null)
        set(value) {
            prefs.edit().putString(scopedKey(currentServerId(), KEY_ACCESS_TOKEN), value).apply()
        }

    override var refreshToken: String?
        get() = prefs.getString(scopedKey(currentServerId(), KEY_REFRESH_TOKEN), null)
        set(value) {
            prefs.edit().putString(scopedKey(currentServerId(), KEY_REFRESH_TOKEN), value).apply()
        }

    override var sessionId: String?
        get() = prefs.getString(scopedKey(currentServerId(), KEY_SESSION_ID), null)
        set(value) {
            prefs.edit().putString(scopedKey(currentServerId(), KEY_SESSION_ID), value).apply()
        }

    override var username: String?
        get() = usernameForServer(currentServerId())
        set(value) {
            prefs.edit().putString(scopedKey(currentServerId(), KEY_USERNAME), value).apply()
        }

    override fun saveTokens(
        accessToken: String,
        refreshToken: String,
        sessionId: String?,
        username: String?,
    ) {
        saveTokens(
            accessToken = accessToken,
            refreshToken = refreshToken,
            sessionId = sessionId,
            username = username,
            role = null,
        )
    }

    fun saveTokens(
        accessToken: String,
        refreshToken: String,
        sessionId: String?,
        username: String?,
        role: String?,
    ) {
        val serverId = currentServerId()
        prefs.edit()
            .putString(scopedKey(serverId, KEY_ACCESS_TOKEN), accessToken)
            .putString(scopedKey(serverId, KEY_REFRESH_TOKEN), refreshToken)
            .apply {
                if (sessionId != null) putString(scopedKey(serverId, KEY_SESSION_ID), sessionId)
                if (username != null) putString(scopedKey(serverId, KEY_USERNAME), username)
                if (role != null) putString(scopedKey(serverId, KEY_ROLE), role)
            }
            .apply()
    }

    override fun clear() {
        clearForServer(currentServerId())
    }

    fun usernameForServer(serverId: String): String? {
        val safeId = sanitizeServerId(serverId)
        return prefs.getString(scopedKey(safeId, KEY_USERNAME), null)
    }

    fun roleForServer(serverId: String): String? {
        val safeId = sanitizeServerId(serverId)
        return prefs.getString(scopedKey(safeId, KEY_ROLE), null)
    }

    fun hasTokensForServer(serverId: String): Boolean {
        val safeId = sanitizeServerId(serverId)
        return !prefs.getString(scopedKey(safeId, KEY_ACCESS_TOKEN), null).isNullOrBlank() ||
            !prefs.getString(scopedKey(safeId, KEY_REFRESH_TOKEN), null).isNullOrBlank()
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
        private const val PREFS_NAME = "audiobook_auth_tokens"
        private const val KEY_ACCESS_TOKEN = "access_token"
        private const val KEY_REFRESH_TOKEN = "refresh_token"
        private const val KEY_SESSION_ID = "session_id"
        private const val KEY_USERNAME = "username"
        private const val KEY_ROLE = "role"

        private fun createPrefs(context: Context): SharedPreferences {
            fun openEncrypted(): SharedPreferences {
                val masterKey = MasterKey.Builder(context)
                    .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                    .build()
                return EncryptedSharedPreferences.create(
                    context,
                    PREFS_NAME,
                    masterKey,
                    EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                    EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
                )
            }

            return runCatching { openEncrypted() }.getOrElse {
                // Recover from Keystore/backup corruption by clearing the corrupted encrypted file and recreating it
                runCatching { context.deleteSharedPreferences(PREFS_NAME) }
                openEncrypted()
            }
        }
    }
}
