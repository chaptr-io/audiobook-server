package com.audiobookserver.app.ui

import com.audiobookserver.app.data.FileAtomics
import java.io.File
import java.net.URI
import java.security.MessageDigest

internal const val SHARED_COVERS_DIR_NAME = "shared_covers"
internal const val DEFAULT_MAX_SHARED_COVERS = 10

internal fun resolveCoverUrl(
    rawUrl: String?,
    serverUrl: String?,
): String? {
    val trimmed = rawUrl?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    val parsedDirect = runCatching { URI(trimmed) }.getOrNull()
    val directScheme = parsedDirect?.scheme?.lowercase()
    if (directScheme != null) {
        return if (parseHttpEndpoint(trimmed) != null) trimmed else null
    }

    val base = serverUrl?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    if (parseHttpEndpoint(base) == null) return null
    val resolved = runCatching {
        URI(base).resolve(trimmed).toString()
    }.getOrNull() ?: return null
    return if (parseHttpEndpoint(resolved) != null) resolved else null
}

internal fun extensionForImageMimeType(mimeType: String): String = when (mimeType.lowercase().substringBefore(';').trim()) {
    "image/png" -> "png"
    "image/webp" -> "webp"
    "image/gif" -> "gif"
    "image/avif" -> "avif"
    else -> "jpg"
}

internal fun sanitizeCoverFileStem(
    title: String?,
    fallback: String = "cover",
): String {
    val cleaned = title
        ?.trim()
        ?.replace(Regex("[^A-Za-z0-9_-]+"), "_")
        ?.replace(Regex("_+"), "_")
        ?.trim('_', '-')
        ?.take(64)
        ?.trim('_', '-')
        .orEmpty()
    return cleaned.ifEmpty { fallback }
}

internal fun writeSharedCoverFile(
    cacheDir: File,
    bytes: ByteArray,
    title: String?,
    maxFiles: Int = DEFAULT_MAX_SHARED_COVERS,
): Pair<File, String> {
    require(bytes.isNotEmpty()) { "Cover bytes must not be empty" }
    val mimeType = WebCoverCache.detectImageMimeType(bytes)
    val ext = extensionForImageMimeType(mimeType)
    val stem = sanitizeCoverFileStem(title)
    val shortHash = sha256HexPrefix(bytes, 12)
    val sharedDir = File(cacheDir, SHARED_COVERS_DIR_NAME).apply { mkdirs() }
    val targetFile = File(sharedDir, "${stem}_$shortHash.$ext")

    if (!targetFile.exists() || targetFile.length() != bytes.size.toLong()) {
        FileAtomics.writeBytesAtomically(targetFile, bytes)
    }
    runCatching { targetFile.setLastModified(System.currentTimeMillis()) }
    pruneSharedCovers(sharedDir, keepFile = targetFile, maxFiles = maxFiles)
    return targetFile to mimeType
}

private fun pruneSharedCovers(
    sharedDir: File,
    keepFile: File,
    maxFiles: Int,
) {
    if (maxFiles <= 0) return
    val files = sharedDir.listFiles { file ->
        file.isFile && !file.name.endsWith(".tmp")
    } ?: return
    if (files.size <= maxFiles) return

    var toDelete = files.size - maxFiles
    for (candidate in files.sortedBy { it.lastModified() }) {
        if (toDelete <= 0) break
        if (candidate.name == keepFile.name) continue
        if (candidate.delete()) {
            toDelete--
        }
    }
}

internal fun clearSharedCovers(cacheDir: File) {
    runCatching {
        val sharedDir = File(cacheDir, SHARED_COVERS_DIR_NAME)
        if (sharedDir.exists()) {
            sharedDir.deleteRecursively()
        }
    }
}

private fun sha256HexPrefix(bytes: ByteArray, hexChars: Int): String {
    val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
    return digest.joinToString("") { "%02x".format(it) }.take(hexChars)
}
