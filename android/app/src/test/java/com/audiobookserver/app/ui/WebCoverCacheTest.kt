package com.audiobookserver.app.ui

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class WebCoverCacheTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun `isCacheableCoverUrl accepts versioned same-origin covers and rejects unversioned or foreign URLs`() {
        val server = "https://books.example.com/library/1"

        assertTrue(
            WebCoverCache.isCacheableCoverUrl(
                "https://books.example.com/api/books/book-1/cover?size=thumb&v=abc",
                server,
            )
        )
        assertTrue(
            WebCoverCache.isCacheableCoverUrl(
                "https://books.example.com:443/api/books/book_2/cover?v=2",
                server,
            )
        )

        // Missing or empty v= token must bypass cache so cover edits don't serve stale data
        assertFalse(WebCoverCache.isCacheableCoverUrl("https://books.example.com/api/books/book-1/cover", server))
        assertFalse(WebCoverCache.isCacheableCoverUrl("https://books.example.com/api/books/book-1/cover?size=thumb&v=", server))

        // Path traversal, non-cover endpoints, and cross-origin URLs
        assertFalse(WebCoverCache.isCacheableCoverUrl("https://books.example.com/api/books/book-1/cover/../audio?v=1", server))
        assertFalse(WebCoverCache.isCacheableCoverUrl("https://books.example.com/api/books/book-1?v=1", server))
        assertFalse(WebCoverCache.isCacheableCoverUrl("https://other.example.com/api/books/book-1/cover?v=1", server))
        assertFalse(WebCoverCache.isCacheableCoverUrl("http://books.example.com/api/books/book-1/cover?v=1", server))
    }

    @Test
    fun `extractSameOriginCoverBookId extracts bookId with or without version param and rejects foreign URLs`() {
        val server = "https://books.example.com/library/1"

        assertEquals(
            "book-1",
            WebCoverCache.extractSameOriginCoverBookId("https://books.example.com/api/books/book-1/cover", server),
        )
        assertEquals(
            "book_2.a",
            WebCoverCache.extractSameOriginCoverBookId("https://books.example.com:443/api/books/book_2.a/cover?size=thumb&v=9", server),
        )
        assertNull(WebCoverCache.extractSameOriginCoverBookId("https://other.example.com/api/books/book-1/cover", server))
        assertNull(WebCoverCache.extractSameOriginCoverBookId("https://books.example.com/api/books/book-1/audio", server))
        assertNull(WebCoverCache.extractSameOriginCoverBookId("https://books.example.com/api/books/book-1/cover/../audio", server))
    }

    @Test
    fun `detectImageMimeType identifies webp, png, gif, avif, and defaults to jpeg`() {
        val webp = "RIFF\u0000\u0000\u0000\u0000WEBPVP8 ".toByteArray(Charsets.ISO_8859_1)
        val png = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
        val gif = "GIF89a".toByteArray(Charsets.US_ASCII)
        val avif = "\u0000\u0000\u0000\u0018ftypavif".toByteArray(Charsets.ISO_8859_1)
        val jpeg = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte())

        assertEquals("image/webp", WebCoverCache.detectImageMimeType(webp))
        assertEquals("image/png", WebCoverCache.detectImageMimeType(png))
        assertEquals("image/gif", WebCoverCache.detectImageMimeType(gif))
        assertEquals("image/avif", WebCoverCache.detectImageMimeType(avif))
        assertEquals("image/jpeg", WebCoverCache.detectImageMimeType(jpeg))
    }

    @Test
    fun `reads, writes, busts by version, isolates origins, evicts LRU, and clears`() {
        val cache = WebCoverCache(tempFolder.newFolder("cover-cache"))
        val serverA = "https://books.example.com"
        val serverB = "https://other.example.com"
        val urlV1 = "$serverA/api/books/b1/cover?size=thumb&v=1"
        val urlV2 = "$serverA/api/books/b1/cover?size=thumb&v=2"
        val bytesV1 = byteArrayOf(1, 2, 3)
        val bytesV2 = byteArrayOf(4, 5, 6, 7)

        assertNull(cache.readCachedCover(serverA, urlV1))
        cache.writeCachedCover(serverA, urlV1, bytesV1, maxFiles = 2)
        cache.writeCachedCover(serverB, "$serverB/api/books/b1/cover?size=thumb&v=1", byteArrayOf(9, 9), maxFiles = 2)

        assertArrayEquals(bytesV1, cache.readCachedCover("https://books.example.com/library/1", urlV1))
        assertArrayEquals(byteArrayOf(9, 9), cache.readCachedCover(serverB, "$serverB/api/books/b1/cover?size=thumb&v=1"))

        // Version change stores separate entry
        cache.writeCachedCover(serverA, urlV2, bytesV2, maxFiles = 2)
        assertArrayEquals(bytesV1, cache.readCachedCover(serverA, urlV1))
        assertArrayEquals(bytesV2, cache.readCachedCover(serverA, urlV2))

        // Reading urlV1 touches its mtime; writing url3 should evict urlV2 (oldest) when maxFiles=2
        Thread.sleep(20)
        assertArrayEquals(bytesV1, cache.readCachedCover(serverA, urlV1))
        Thread.sleep(20)
        val url3 = "$serverA/api/books/b3/cover?size=thumb&v=1"
        cache.writeCachedCover(serverA, url3, byteArrayOf(7, 8), maxFiles = 2)

        assertArrayEquals(bytesV1, cache.readCachedCover(serverA, urlV1))
        assertArrayEquals(byteArrayOf(7, 8), cache.readCachedCover(serverA, url3))
        assertNull(cache.readCachedCover(serverA, urlV2))

        // Clearing serverA preserves serverB
        cache.clear(serverA)
        assertNull(cache.readCachedCover(serverA, urlV1))
        assertArrayEquals(byteArrayOf(9, 9), cache.readCachedCover(serverB, "$serverB/api/books/b1/cover?size=thumb&v=1"))

        cache.clear()
        assertNull(cache.readCachedCover(serverB, "$serverB/api/books/b1/cover?size=thumb&v=1"))
    }

    @Test
    fun `clearWebCachesForRemovedServer always clears scoped serverId covers even when another profile shares origin`() {
        val root = tempFolder.newFolder("remove-server-cache")
        val shellCache = WebShellCache(root)
        val assetCache = WebAssetCache(root)
        val coverCache = WebCoverCache(root)

        val origin = "https://books.example.com"
        val coverUrl = "$origin/api/books/b1/cover?size=thumb&v=1"
        val assetUrl = "$origin/assets/index-abc123.js"

        shellCache.writeCachedHtml(origin, "<!doctype html><html></html>".toByteArray())
        assetCache.writeCachedAsset(origin, assetUrl, "console.log(1);".toByteArray())
        coverCache.writeCachedCover(origin, coverUrl, byteArrayOf(1, 1), serverId = "srv-a")
        coverCache.writeCachedCover(origin, coverUrl, byteArrayOf(2, 2), serverId = "srv-b")
        // Legacy pre-v1.16.11 unscoped entry
        coverCache.writeCachedCover(origin, coverUrl, byteArrayOf(3, 3), serverId = null)

        // Removing srv-a while srv-b still shares the origin must wipe srv-a's scoped covers
        // without touching srv-b's covers, legacy unscoped covers, shell cache, or asset cache.
        clearWebCachesForRemovedServer(
            serverUrl = origin,
            serverId = "srv-a",
            otherProfileSharesOrigin = true,
            webShellCache = shellCache,
            webAssetCache = assetCache,
            webCoverCache = coverCache,
        )

        assertNull(coverCache.readCachedCover(origin, coverUrl, serverId = "srv-a"))
        assertArrayEquals(byteArrayOf(2, 2), coverCache.readCachedCover(origin, coverUrl, serverId = "srv-b"))
        assertArrayEquals(byteArrayOf(3, 3), coverCache.readCachedCover(origin, coverUrl, serverId = null))
        assertTrue(shellCache.readCachedHtml(origin) != null)
        assertTrue(assetCache.hasCachedAsset(origin, assetUrl))

        // Removing srv-b (last profile for origin) wipes srv-b's scoped covers AND shared/legacy caches.
        clearWebCachesForRemovedServer(
            serverUrl = origin,
            serverId = "srv-b",
            otherProfileSharesOrigin = false,
            webShellCache = shellCache,
            webAssetCache = assetCache,
            webCoverCache = coverCache,
        )

        assertNull(coverCache.readCachedCover(origin, coverUrl, serverId = "srv-b"))
        assertNull(coverCache.readCachedCover(origin, coverUrl, serverId = null))
        assertNull(shellCache.readCachedHtml(origin))
        assertFalse(assetCache.hasCachedAsset(origin, assetUrl))
    }
}
