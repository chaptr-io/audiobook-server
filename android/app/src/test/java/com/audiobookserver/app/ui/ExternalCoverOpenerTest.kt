package com.audiobookserver.app.ui

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ExternalCoverOpenerTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun `resolveCoverUrl resolves relative paths against server url and preserves absolute http urls`() {
        assertEquals(
            "https://books.example.com/api/books/book-1/cover?v=abc",
            resolveCoverUrl("/api/books/book-1/cover?v=abc", "https://books.example.com"),
        )
        assertEquals(
            "http://192.168.1.50:3000/api/books/book-1/cover",
            resolveCoverUrl("/api/books/book-1/cover", "http://192.168.1.50:3000/"),
        )
        assertEquals(
            "https://m.media-amazon.com/images/cover.jpg",
            resolveCoverUrl("https://m.media-amazon.com/images/cover.jpg", "https://books.example.com"),
        )
    }

    @Test
    fun `resolveCoverUrl rejects blank, invalid, and non-http schemes`() {
        assertNull(resolveCoverUrl(null, "https://books.example.com"))
        assertNull(resolveCoverUrl("   ", "https://books.example.com"))
        assertNull(resolveCoverUrl("javascript:alert(1)", "https://books.example.com"))
        assertNull(resolveCoverUrl("file:///etc/passwd", "https://books.example.com"))
        assertNull(resolveCoverUrl("data:image/png;base64,AAAA", "https://books.example.com"))
        assertNull(resolveCoverUrl("/api/books/1/cover", null))
        assertNull(resolveCoverUrl("/api/books/1/cover", "not-a-url"))
    }

    @Test
    fun `extensionForImageMimeType maps supported image types and defaults to jpg`() {
        assertEquals("png", extensionForImageMimeType("image/png"))
        assertEquals("webp", extensionForImageMimeType("image/webp; charset=utf-8"))
        assertEquals("gif", extensionForImageMimeType("IMAGE/GIF"))
        assertEquals("avif", extensionForImageMimeType("image/avif"))
        assertEquals("jpg", extensionForImageMimeType("image/jpeg"))
        assertEquals("jpg", extensionForImageMimeType("application/octet-stream"))
    }

    @Test
    fun `sanitizeCoverFileStem strips unsafe characters and falls back cleanly`() {
        assertEquals("Dune_Messiah", sanitizeCoverFileStem("Dune: Messiah!"))
        assertEquals("etc_passwd", sanitizeCoverFileStem("../../../etc/passwd"))
        assertEquals("cover", sanitizeCoverFileStem("...///..."))
        assertEquals("cover", sanitizeCoverFileStem("   "))
        assertEquals("cover", sanitizeCoverFileStem(null))
        val longStem = sanitizeCoverFileStem("a".repeat(120))
        assertEquals(64, longStem.length)
    }

    @Test
    fun `writeSharedCoverFile detects mime type, writes atomically, and prunes oldest files`() {
        val cacheDir = tempFolder.newFolder("cache")
        val pngHeader = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x01)
        val jpegBytes1 = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte(), 0x01)
        val jpegBytes2 = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte(), 0x02)

        val (file1, mime1) = writeSharedCoverFile(cacheDir, pngHeader, "Project Hail Mary", maxFiles = 2)
        assertEquals("image/png", mime1)
        assertTrue(file1.exists())
        assertTrue(file1.name.startsWith("Project_Hail_Mary_"))
        assertTrue(file1.name.endsWith(".png"))
        file1.setLastModified(1_000L)

        val (file2, mime2) = writeSharedCoverFile(cacheDir, jpegBytes1, "Dune", maxFiles = 2)
        assertEquals("image/jpeg", mime2)
        assertTrue(file2.exists())
        assertTrue(file2.name.endsWith(".jpg"))
        file2.setLastModified(2_000L)

        val (file3, _) = writeSharedCoverFile(cacheDir, jpegBytes2, "Foundation", maxFiles = 2)
        assertTrue(file3.exists())

        val sharedDir = File(cacheDir, SHARED_COVERS_DIR_NAME)
        val remaining = sharedDir.listFiles { f -> f.isFile && !f.name.endsWith(".tmp") }.orEmpty()
        assertEquals(2, remaining.size)
        assertTrue(remaining.any { it.name == file2.name })
        assertTrue(remaining.any { it.name == file3.name })
    }

    @Test
    fun `clearSharedCovers removes cached shared cover directory cleanly (F-23)`() {
        val cacheDir = tempFolder.newFolder("cache-clear")
        val pngHeader = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x01)
        val (file, _) = writeSharedCoverFile(cacheDir, pngHeader, "Cover")
        assertTrue(file.exists())

        clearSharedCovers(cacheDir)

        assertTrue(!File(cacheDir, SHARED_COVERS_DIR_NAME).exists())
        // Calling again when absent is a safe no-op
        clearSharedCovers(cacheDir)
    }
}
