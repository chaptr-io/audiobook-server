package com.audiobookserver.app.data

import kotlinx.serialization.Serializable
import java.net.URI
import java.util.UUID

@Serializable
data class SavedServer(
    val id: String,
    val url: String,
    val label: String = "",
    val addedAt: Long = System.currentTimeMillis(),
    val lastUsedAt: Long = System.currentTimeMillis(),
)

fun normalizeUrl(raw: String): String {
    val trimmed = raw.trim().trimEnd('/')
    if (trimmed.isEmpty()) return ""
    return if (trimmed.startsWith("http://", ignoreCase = true) ||
        trimmed.startsWith("https://", ignoreCase = true)
    ) {
        trimmed
    } else {
        "https://$trimmed"
    }
}

object ServerRegistryHelper {
    fun sanitizeServerId(id: String): String =
        id.trim().replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { ServerConfigStore.DEFAULT_SERVER_ID }

    fun canonicalUrlKey(rawUrl: String): String {
        val normalized = normalizeUrl(rawUrl)
        if (normalized.isEmpty()) return ""
        val parsed = runCatching { URI(normalized) }.getOrNull() ?: return normalized.lowercase()
        val scheme = parsed.scheme?.lowercase() ?: return normalized.lowercase()
        val host = parsed.host?.lowercase() ?: return normalized.lowercase()
        val port = parsed.port
        val defaultPort = (scheme == "http" && port == 80) || (scheme == "https" && port == 443)
        val portPart = if (port > 0 && !defaultPort) ":$port" else ""
        val path = parsed.rawPath?.trimEnd('/').orEmpty()
        return "$scheme://$host$portPart$path"
    }

    fun addOrUpdate(
        servers: List<SavedServer>,
        rawUrl: String,
        label: String = "",
        nowMs: Long = System.currentTimeMillis(),
        allowDuplicateUrl: Boolean = false,
        idGenerator: () -> String = { "srv_${UUID.randomUUID().toString().replace("-", "").take(12)}" },
    ): Pair<List<SavedServer>, SavedServer> {
        val normalized = normalizeUrl(rawUrl)
        val targetKey = canonicalUrlKey(normalized)
        val trimmedLabel = label.trim()
        val existingIdx = if (allowDuplicateUrl) {
            -1
        } else {
            servers.indexOfFirst { canonicalUrlKey(it.url) == targetKey }
        }
        if (existingIdx >= 0) {
            val existing = servers[existingIdx]
            val updated = existing.copy(
                url = normalized,
                label = if (trimmedLabel.isNotEmpty()) trimmedLabel else existing.label,
                lastUsedAt = nowMs,
            )
            val next = servers.toMutableList()
            next[existingIdx] = updated
            return next to updated
        }
        val existingIds = servers.mapTo(HashSet()) { it.id }
        var newId = sanitizeServerId(idGenerator())
        while (existingIds.contains(newId)) {
            newId = sanitizeServerId("srv_${UUID.randomUUID().toString().replace("-", "").take(12)}")
        }
        val created = SavedServer(
            id = newId,
            url = normalized,
            label = trimmedLabel,
            addedAt = nowMs,
            lastUsedAt = nowMs,
        )
        return (servers + created) to created
    }

    fun rename(
        servers: List<SavedServer>,
        serverId: String,
        label: String,
    ): List<SavedServer> {
        val trimmed = label.trim()
        return servers.map { server ->
            if (server.id == serverId) server.copy(label = trimmed) else server
        }
    }

    fun remove(
        servers: List<SavedServer>,
        activeServerId: String?,
        removeServerId: String,
    ): Pair<List<SavedServer>, String?> {
        val remaining = servers.filterNot { it.id == removeServerId }
        if (remaining.isEmpty()) return emptyList<SavedServer>() to null
        val nextActive = if (activeServerId == removeServerId) {
            remaining.maxByOrNull { it.lastUsedAt }?.id
        } else {
            activeServerId?.takeIf { id -> remaining.any { it.id == id } }
                ?: remaining.maxByOrNull { it.lastUsedAt }?.id
        }
        return remaining to nextActive
    }

    fun displayTitle(server: SavedServer): String {
        val custom = server.label.trim()
        if (custom.isNotEmpty()) return custom
        val parsed = runCatching { URI(server.url) }.getOrNull()
        val host = parsed?.host?.takeIf { it.isNotBlank() }
        if (host != null) {
            val port = parsed.port
            val scheme = parsed.scheme?.lowercase()
            val defaultPort = (scheme == "http" && port == 80) || (scheme == "https" && port == 443)
            return if (port > 0 && !defaultPort) "$host:$port" else host
        }
        return server.url
    }

    fun findAbandonedEmptyProfileIds(
        servers: List<SavedServer>,
        keepServerId: String?,
        isEmptyProfile: (SavedServer) -> Boolean,
    ): List<String> {
        val toRemove = ArrayList<String>()
        val grouped = servers.groupBy { canonicalUrlKey(it.url) }
        for ((_, group) in grouped) {
            if (group.size <= 1) continue
            var remaining = group.size
            for (server in group) {
                if (remaining <= 1) break
                if (server.id != keepServerId && isEmptyProfile(server)) {
                    toRemove.add(server.id)
                    remaining--
                }
            }
        }
        return toRemove
    }
}
