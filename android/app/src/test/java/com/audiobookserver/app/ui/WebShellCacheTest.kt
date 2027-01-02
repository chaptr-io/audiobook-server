package com.audiobookserver.app.ui

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class WebShellCacheTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun `isSpaNavigationUrl matches same-origin SPA routes and rejects assets, APIs, and cross-origin URLs`() {
        val server = "https://books.example.com"

        assertTrue(WebShellCache.isSpaNavigationUrl("https://books.example.com", server))
        assertTrue(WebShellCache.isSpaNavigationUrl("https://books.example.com/", server))
        assertTrue(WebShellCache.isSpaNavigationUrl("https://books.example.com/library/lib-1", server))
        assertTrue(WebShellCache.isSpaNavigationUrl("https://books.example.com/books/book-1?t=1", server))
        assertTrue(WebShellCache.isSpaNavigationUrl("https://books.example.com:443/downloads", server))

        assertFalse(WebShellCache.isSpaNavigationUrl("https://books.example.com/api/books", server))
        assertFalse(WebShellCache.isSpaNavigationUrl("https://books.example.com/api", server))
        assertFalse(WebShellCache.isSpaNavigationUrl("https://books.example.com/health", server))
        assertFalse(WebShellCache.isSpaNavigationUrl("https://books.example.com/assets/index-123.js", server))
        assertFalse(WebShellCache.isSpaNavigationUrl("https://books.example.com/manifest.webmanifest", server))
        assertFalse(WebShellCache.isSpaNavigationUrl("https://books.example.com/sw.js", server))
        assertFalse(WebShellCache.isSpaNavigationUrl("https://books.example.com/favicon.ico", server))
        assertFalse(WebShellCache.isSpaNavigationUrl("https://other.example.com/", server))
        assertFalse(WebShellCache.isSpaNavigationUrl("http://books.example.com/", server))
    }

    @Test
    fun `reads, writes with change detection, and clears cached HTML`() {
        val cache = WebShellCache(tempFolder.newFolder("cache"))
        val server = "http://192.168.1.10:3000"
        val htmlV1 = "<!doctype html><html><script src=\"/assets/v1.js\"></script></html>".toByteArray()
        val htmlV2 = "<!doctype html><html><script src=\"/assets/v2.js\"></script></html>".toByteArray()

        assertNull(cache.readCachedHtml(server))

        val firstWrite = cache.writeCachedHtml(server, htmlV1)
        assertTrue(firstWrite.updated)
        assertFalse(firstWrite.replacedPrevious)
        assertArrayEquals(htmlV1, cache.readCachedHtml(server))

        val sameWrite = cache.writeCachedHtml("http://192.168.1.10:3000/library/1", htmlV1)
        assertFalse(sameWrite.updated)
        assertFalse(sameWrite.replacedPrevious)

        val secondWrite = cache.writeCachedHtml(server, htmlV2)
        assertTrue(secondWrite.updated)
        assertTrue(secondWrite.replacedPrevious)
        assertArrayEquals(htmlV2, cache.readCachedHtml(server))

        cache.clear(server)
        assertNull(cache.readCachedHtml(server))
    }

    @Test
    fun `caches CSP sidecar header with fallback to DEFAULT_WEB_SHELL_CSP and builds security headers`() {
        val cache = WebShellCache(tempFolder.newFolder("csp-cache"))
        val server = "https://books.example.com"
        val html = "<!doctype html><html><body>ok</body></html>".toByteArray()
        val customCsp = "default-src 'self'; script-src 'self'; object-src 'none'"

        // Fallback before any CSP is written (upgrade from older cached shell)
        assertEquals(WebShellCache.DEFAULT_WEB_SHELL_CSP, cache.readCachedCsp(server))

        cache.writeCachedHtml(server, html)
        assertEquals(WebShellCache.DEFAULT_WEB_SHELL_CSP, cache.readCachedCsp(server))

        cache.writeCachedHtml(server, html, customCsp)
        assertEquals(customCsp, cache.readCachedCsp(server))

        val headers = WebShellCache.buildResponseHeaders(cache.readCachedCsp(server))
        assertEquals("no-cache", headers["Cache-Control"])
        assertEquals(customCsp, headers["Content-Security-Policy"])
        assertEquals("nosniff", headers["X-Content-Type-Options"])
        assertEquals("strict-origin-when-cross-origin", headers["Referrer-Policy"])
        assertEquals("camera=(), microphone=(), geolocation=()", headers["Permissions-Policy"])

        cache.clear(server)
        assertEquals(WebShellCache.DEFAULT_WEB_SHELL_CSP, cache.readCachedCsp(server))
    }

    @Test
    fun `detects reload requests from Cache-Control headers`() {
        assertTrue(WebShellCache.isReloadRequest(mapOf("Cache-Control" to "max-age=0")))
        assertTrue(WebShellCache.isReloadRequest(mapOf("cache-control" to "no-cache")))
        assertTrue(WebShellCache.isReloadRequest(mapOf("Cache-Control" to "no-cache, max-age=0")))
        assertFalse(WebShellCache.isReloadRequest(mapOf("Cache-Control" to "public, max-age=3600")))
        assertFalse(WebShellCache.isReloadRequest(emptyMap()))
        assertFalse(WebShellCache.isReloadRequest(null))
    }
}
