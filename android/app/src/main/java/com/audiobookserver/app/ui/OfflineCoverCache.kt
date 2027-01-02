package com.audiobookserver.app.ui

import android.graphics.Bitmap
import android.util.LruCache
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.util.concurrent.ConcurrentHashMap

internal object OfflineCoverCache {
    private const val MAX_CACHE_BYTES = 16 * 1024 * 1024

    private val bitmapCache = object : LruCache<String, Bitmap>(MAX_CACHE_BYTES) {
        override fun sizeOf(key: String, value: Bitmap): Int =
            value.allocationByteCount.coerceAtLeast(1)
    }

    private val pathCache = ConcurrentHashMap<String, String>()

    fun evictAll() {
        bitmapCache.evictAll()
        pathCache.clear()
    }

    fun trimMemory(level: Int) {
        if (level >= android.content.ComponentCallbacks2.TRIM_MEMORY_MODERATE) {
            evictAll()
        } else if (level >= android.content.ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) {
            bitmapCache.trimToSize(MAX_CACHE_BYTES / 2)
        }
    }

    private fun pathCacheKey(serverId: String?, bookId: String): String =
        "${serverId.orEmpty()}::$bookId"

    private fun cacheKey(path: String, lastModified: Long, maxSizePx: Int): String =
        "$path@$lastModified@$maxSizePx"

    fun getCached(
        bookId: String,
        maxSizePx: Int,
        serverId: String? = null,
        coverFileProvider: ((String) -> File?)? = null,
    ): Bitmap? {
        val pKey = pathCacheKey(serverId, bookId)
        val pathAndMtime = pathCache[pKey] ?: return null
        if (coverFileProvider != null) {
            val file = coverFileProvider(bookId) ?: return null
            val expected = "${file.absolutePath}@${runCatching { file.lastModified() }.getOrDefault(0L)}"
            if (expected != pathAndMtime) return null
        }
        return bitmapCache.get("$pathAndMtime@$maxSizePx")
    }

    fun load(
        bookId: String,
        maxSizePx: Int,
        serverId: String? = null,
        coverFileProvider: (String) -> File?,
    ): Bitmap? {
        val pKey = pathCacheKey(serverId, bookId)
        val file = coverFileProvider(bookId)
        if (file == null) {
            pathCache.remove(pKey)
            return null
        }
        val path = file.absolutePath
        val lastModified = runCatching { file.lastModified() }.getOrDefault(0L)
        pathCache[pKey] = "$path@$lastModified"
        val key = cacheKey(path, lastModified, maxSizePx)
        bitmapCache.get(key)?.let { return it }
        val decoded = decodeSampledBitmap(path, maxSizePx) ?: return null
        bitmapCache.put(key, decoded)
        return decoded
    }

    private fun decodeSampledBitmap(path: String, maxSizePx: Int): Bitmap? =
        CoverBitmapDecoder.decodeDownsampledFile(path, maxSizePx)
}

@Composable
internal fun rememberOfflineCoverBitmap(
    serverId: String?,
    bookId: String,
    maxSizePx: Int,
    coverFileProvider: (String) -> File?,
): Bitmap? {
    val cached = remember(serverId, bookId, maxSizePx, coverFileProvider) {
        OfflineCoverCache.getCached(bookId, maxSizePx, serverId, coverFileProvider)
    }
    var bitmap by remember(serverId, bookId, maxSizePx, coverFileProvider) { mutableStateOf(cached) }
    LaunchedEffect(serverId, bookId, maxSizePx, coverFileProvider) {
        bitmap = withContext(Dispatchers.IO) {
            OfflineCoverCache.load(bookId, maxSizePx, serverId, coverFileProvider)
        }
    }
    return bitmap
}

@Composable
internal fun rememberOfflineCoverImage(
    serverId: String?,
    bookId: String,
    maxSizePx: Int,
    coverFileProvider: (String) -> File?,
): ImageBitmap? {
    val bitmap = rememberOfflineCoverBitmap(
        serverId = serverId,
        bookId = bookId,
        maxSizePx = maxSizePx,
        coverFileProvider = coverFileProvider,
    )
    return remember(bitmap) { bitmap?.asImageBitmap() }
}
