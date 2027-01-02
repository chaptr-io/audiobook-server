package com.audiobookserver.app.ui

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.webkit.MimeTypeMap
import android.webkit.WebChromeClient

internal data class FileChooserIntentSpec(
    val primaryType: String,
    val extraMimeTypes: List<String>,
    val allowMultiple: Boolean,
    val chooserTitle: String,
)

private val FALLBACK_EXTENSION_MIME = mapOf(
    "jpg" to "image/jpeg",
    "jpeg" to "image/jpeg",
    "png" to "image/png",
    "webp" to "image/webp",
    "gif" to "image/gif",
    "avif" to "image/avif",
    "heic" to "image/heic",
    "heif" to "image/heif",
    "bmp" to "image/bmp",
    "mp3" to "audio/mpeg",
    "m4a" to "audio/mp4",
    "m4b" to "audio/mp4",
    "ogg" to "audio/ogg",
    "opus" to "audio/opus",
    "cue" to "application/x-cue",
    "json" to "application/json",
    "nfo" to "text/plain",
    "opf" to "application/oebps-package+xml",
    "txt" to "text/plain",
)

private val AUDIOBOOK_EXTENSIONS = setOf(".m4b", ".mp3", ".m4a", ".ogg", ".opus")

internal fun defaultExtensionToMime(extension: String): String? {
    val clean = extension.trim().lowercase().removePrefix(".")
    if (clean.isEmpty()) return null
    return FALLBACK_EXTENSION_MIME[clean]
        ?: runCatching { MimeTypeMap.getSingleton()?.getMimeTypeFromExtension(clean) }.getOrNull()
}

internal fun normalizeAcceptMimeTypes(
    acceptTypes: Array<String>?,
    extensionToMime: (String) -> String? = ::defaultExtensionToMime,
): List<String> {
    if (acceptTypes.isNullOrEmpty()) return emptyList()

    val resolved = LinkedHashSet<String>()
    for (rawEntry in acceptTypes) {
        for (token in rawEntry.split(',')) {
            val normalized = token.trim().lowercase()
            if (normalized.isEmpty()) continue
            if (normalized == "*/*") return emptyList()

            val mime = if (normalized.startsWith('.')) {
                extensionToMime(normalized.removePrefix("."))?.trim()?.lowercase()
            } else {
                normalized
            }

            if (mime != null && mime.contains('/')) {
                val category = mime.substringBefore('/')
                val subtype = mime.substringAfter('/')
                if (category.isNotEmpty() && subtype.isNotEmpty()) {
                    resolved.add(mime)
                }
            }
        }
    }
    return resolved.toList()
}

internal fun buildFileChooserSpec(
    acceptTypes: Array<String>?,
    allowMultiple: Boolean,
    title: CharSequence?,
    extensionToMime: (String) -> String? = ::defaultExtensionToMime,
): FileChooserIntentSpec {
    val rawTokens = acceptTypes
        ?.flatMap { it.split(',') }
        ?.map { it.trim().lowercase() }
        ?.filter { it.isNotEmpty() }
        .orEmpty()
    val requestsAudiobookFiles = rawTokens.any { it in AUDIOBOOK_EXTENSIONS || it.startsWith("audio/") }
    val requestsM4b = rawTokens.contains(".m4b")

    val mimeTypes = if (requestsM4b) {
        // Android's document picker often classifies .m4b as application/octet-stream or
        // non-standard audio MIME types and greys them out when EXTRA_MIME_TYPES is set.
        emptyList()
    } else {
        normalizeAcceptMimeTypes(acceptTypes, extensionToMime)
    }
    val primaryType = when {
        mimeTypes.isEmpty() -> "*/*"

        mimeTypes.size == 1 -> mimeTypes[0]

        else -> {
            val categories = mimeTypes.map { it.substringBefore('/') }.toSet()
            if (categories.size == 1 && !categories.contains("*")) {
                "${categories.first()}/*"
            } else {
                "*/*"
            }
        }
    }
    val extraMimeTypes = if (mimeTypes.size > 1) mimeTypes else emptyList()
    val explicitTitle = title?.toString()?.trim()?.takeIf { it.isNotEmpty() }
    val chooserTitle = explicitTitle ?: when {
        requestsAudiobookFiles -> "Choose audiobook files"
        primaryType == "image/*" || primaryType.startsWith("image/") -> "Choose image"
        else -> "Choose file"
    }
    return FileChooserIntentSpec(
        primaryType = primaryType,
        extraMimeTypes = extraMimeTypes,
        allowMultiple = allowMultiple,
        chooserTitle = chooserTitle,
    )
}

fun createFileChooserIntent(params: WebChromeClient.FileChooserParams?): Intent {
    val allowMultiple = params?.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE
    val spec = buildFileChooserSpec(
        acceptTypes = params?.acceptTypes,
        allowMultiple = allowMultiple,
        title = params?.title,
    )
    val contentIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        type = spec.primaryType
        if (spec.extraMimeTypes.isNotEmpty()) {
            putExtra(Intent.EXTRA_MIME_TYPES, spec.extraMimeTypes.toTypedArray())
        }
        if (spec.allowMultiple) {
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }
    }
    return Intent.createChooser(contentIntent, spec.chooserTitle)
}

internal fun <T> collectSelectedItems(
    resultCode: Int,
    okCode: Int,
    singleItem: T?,
    clipItems: List<T?>,
): List<T>? {
    if (resultCode != okCode) return null
    val selected = LinkedHashSet<T>()
    for (item in clipItems) {
        if (item != null) {
            selected.add(item)
        }
    }
    if (selected.isNotEmpty()) {
        return selected.toList()
    }
    return if (singleItem != null) listOf(singleItem) else null
}

fun extractFileChooserUris(resultCode: Int, data: Intent?): Array<Uri>? {
    if (resultCode != Activity.RESULT_OK || data == null) return null
    val clipUris = data.clipData?.let { clip ->
        List(clip.itemCount) { index -> clip.getItemAt(index)?.uri }
    }.orEmpty()
    val selected = collectSelectedItems(
        resultCode = resultCode,
        okCode = Activity.RESULT_OK,
        singleItem = data.data,
        clipItems = clipUris,
    )
    if (!selected.isNullOrEmpty()) {
        return selected.toTypedArray()
    }
    return WebChromeClient.FileChooserParams.parseResult(resultCode, data)
}
