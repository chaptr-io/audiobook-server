package com.audiobookserver.app.ui

import java.io.File
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class WebAssetCacheTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun `isCacheableAssetUrl accepts same-origin hashed assets and rejects others`() {
        val server = "https://books.example.com/library/1"

        assertTrue(WebAssetCache.isCacheableAssetUrl("https://books.example.com/assets/index-abc123.js", server))
        assertTrue(WebAssetCache.isCacheableAssetUrl("https://books.example.com:443/assets/vendor-1.mjs", server))
        assertTrue(WebAssetCache.isCacheableAssetUrl("https://books.example.com/assets/index-CE1zSwqp.css", server))
        assertTrue(WebAssetCache.isCacheableAssetUrl("https://books.example.com/assets/inter-latin-wght-normal-abc123.woff2", server))

        assertFalse(WebAssetCache.isCacheableAssetUrl("https://books.example.com/assets/nested/file.js", server))
        assertFalse(WebAssetCache.isCacheableAssetUrl("https://books.example.com/assets/../index.js", server))
        assertFalse(WebAssetCache.isCacheableAssetUrl("https://books.example.com/assets/logo.png", server))
        assertFalse(WebAssetCache.isCacheableAssetUrl("https://books.example.com/api/books", server))
        assertFalse(WebAssetCache.isCacheableAssetUrl("https://books.example.com/sw.js", server))
        assertFalse(WebAssetCache.isCacheableAssetUrl("https://other.example.com/assets/index-abc123.js", server))
        assertFalse(WebAssetCache.isCacheableAssetUrl("http://books.example.com/assets/index-abc123.js", server))
    }

    @Test
    fun `mimeTypeFor maps js, mjs, and css properly`() {
        assertEquals("application/javascript", WebAssetCache.mimeTypeFor("https://a.test/assets/app-123.js?v=1"))
        assertEquals("application/javascript", WebAssetCache.mimeTypeFor("https://a.test/assets/app-123.mjs"))
        assertEquals("text/css", WebAssetCache.mimeTypeFor("https://a.test/assets/app-123.css"))
        assertEquals("font/woff2", WebAssetCache.mimeTypeFor("https://a.test/assets/inter-latin-wght-normal-abc123.woff2"))
    }

    @Test
    fun `extractShellAssetPaths deduplicates script, modulepreload, and stylesheet refs`() {
        val html = """
            <!doctype html>
            <html>
              <head>
                <script type="module" crossorigin src="/assets/index-111.js"></script>
                <link rel="modulepreload" crossorigin href="/assets/vendor-222.js">
                <link rel="modulepreload" crossorigin href="/assets/vendor-222.js">
                <link rel="stylesheet" crossorigin href="/assets/index-333.css">
                <link rel="icon" href="/favicon.svg">
              </head>
            </html>
        """.trimIndent().toByteArray()

        assertEquals(
            listOf("/assets/index-111.js", "/assets/vendor-222.js", "/assets/index-333.css"),
            WebAssetCache.extractShellAssetPaths(html),
        )
    }

    @Test
    fun `reads, writes, isolates by origin, prunes oldest, and clears`() {
        val root = tempFolder.newFolder("asset-cache")
        val cache = WebAssetCache(root)
        val serverA = "https://books.example.com"
        val serverB = "https://other.example.com"
        val urlA = "$serverA/assets/index-aaa.js"
        val urlB = "$serverB/assets/index-aaa.js"
        val bytesA = "console.log('A')".toByteArray()
        val bytesB = "console.log('B')".toByteArray()

        assertFalse(cache.hasCachedAsset(serverA, urlA))
        assertNull(cache.readCachedAsset(serverA, urlA))

        cache.writeCachedAsset(serverA, urlA, bytesA)
        cache.writeCachedAsset(serverB, urlB, bytesB)

        assertTrue(cache.hasCachedAsset(serverA, "$serverA/assets/index-aaa.js"))
        assertArrayEquals(bytesA, cache.readCachedAsset("https://books.example.com/library/2", urlA))
        assertArrayEquals(bytesB, cache.readCachedAsset(serverB, urlB))

        // Write 3 more files and prune keeping max 2, preserving index-aaa.js via keepFilenames
        cache.writeCachedAsset(serverA, "$serverA/assets/chunk-1.js", "1".toByteArray())
        cache.writeCachedAsset(serverA, "$serverA/assets/chunk-2.js", "2".toByteArray())
        cache.writeCachedAsset(serverA, "$serverA/assets/chunk-3.css", "3".toByteArray())

        // Backdate chunk-1.js and chunk-2.js so eviction order is deterministic
        val originDirs = File(root, "web_asset_cache").listFiles()!!.toList()
        originDirs.forEach { d ->
            File(d, "chunk-1.js").takeIf { it.exists() }?.setLastModified(1000L)
            File(d, "chunk-2.js").takeIf { it.exists() }?.setLastModified(2000L)
            File(d, "chunk-3.css").takeIf { it.exists() }?.setLastModified(3000L)
            File(d, "index-aaa.js").takeIf { it.exists() }?.setLastModified(500L)
        }

        cache.pruneToMaxFiles(serverA, keepFilenames = setOf("index-aaa.js"), maxFiles = 2)

        assertTrue(cache.hasCachedAsset(serverA, urlA))
        assertTrue(cache.hasCachedAsset(serverA, "$serverA/assets/chunk-3.css"))
        assertFalse(cache.hasCachedAsset(serverA, "$serverA/assets/chunk-1.js"))
        assertFalse(cache.hasCachedAsset(serverA, "$serverA/assets/chunk-2.js"))

        // Origin B stays intact when clearing A
        cache.clear(serverA)
        assertNull(cache.readCachedAsset(serverA, urlA))
        assertArrayEquals(bytesB, cache.readCachedAsset(serverB, urlB))

        cache.clear()
        assertNull(cache.readCachedAsset(serverB, urlB))
    }

    @Test
    fun `isValidAssetContentType accepts matching asset MIME types and rejects HTML fallbacks`() {
        assertTrue(WebAssetCache.isValidAssetContentType("https://a.test/assets/app-123.js", "application/javascript; charset=utf-8"))
        assertTrue(WebAssetCache.isValidAssetContentType("https://a.test/assets/app-123.mjs", "text/javascript"))
        assertTrue(WebAssetCache.isValidAssetContentType("https://a.test/assets/app-123.css", "text/css; charset=utf-8"))
        assertTrue(WebAssetCache.isValidAssetContentType("https://a.test/assets/inter-123.woff2", "font/woff2"))
        assertTrue(WebAssetCache.isValidAssetContentType("https://a.test/assets/inter-123.woff2", "application/octet-stream"))
        assertTrue(WebAssetCache.isValidAssetContentType("https://a.test/assets/inter-123.woff2", null))

        assertFalse(WebAssetCache.isValidAssetContentType("https://a.test/assets/app-123.js", "text/html; charset=utf-8"))
        assertFalse(WebAssetCache.isValidAssetContentType("https://a.test/assets/app-123.css", "text/html"))
        assertFalse(WebAssetCache.isValidAssetContentType("https://a.test/assets/inter-123.woff2", "text/html"))
        assertFalse(WebAssetCache.isValidAssetContentType("https://a.test/assets/app-123.js", "text/css"))
        assertFalse(WebAssetCache.isValidAssetContentType("https://a.test/assets/app-123.css", "application/javascript"))
    }

    @Test
    fun `hasAllShellAssets rejects dev HTML without built assets and requires every referenced asset to be cached`() {
        val cache = WebAssetCache(tempFolder.newFolder("shell-assets"))
        val server = "https://books.example.com"
        val devHtml = """
            <!doctype html>
            <html>
              <head><script type="module" src="/@vite/client"></script></head>
              <body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body>
            </html>
        """.trimIndent().toByteArray()
        assertFalse(cache.hasAllShellAssets(server, devHtml))

        val prodHtml = """
            <!doctype html>
            <html>
              <head>
                <script type="module" crossorigin src="/assets/index-111.js"></script>
                <link rel="stylesheet" crossorigin href="/assets/index-333.css">
              </head>
            </html>
        """.trimIndent().toByteArray()
        assertFalse(cache.hasAllShellAssets(server, prodHtml))

        cache.writeCachedAsset(server, "$server/assets/index-111.js", "console.log(1)".toByteArray())
        assertFalse(cache.hasAllShellAssets(server, prodHtml))

        cache.writeCachedAsset(server, "$server/assets/index-333.css", "body{}".toByteArray())
        assertTrue(cache.hasAllShellAssets(server, prodHtml))
    }
}
