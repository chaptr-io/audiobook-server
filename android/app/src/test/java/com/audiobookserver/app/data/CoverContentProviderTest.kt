package com.audiobookserver.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.io.path.createTempDirectory

class CoverContentProviderTest {

    @Test
    fun `extractCoverVersionToken extracts and sanitizes v parameter`() {
        assertEquals(
            "abc123def456",
            CoverContentProvider.extractCoverVersionToken("/api/books/book-1/cover?v=abc123def456"),
        )
        assertEquals(
            "u-123_4",
            CoverContentProvider.extractCoverVersionToken("/api/books/book-1/cover?size=thumb&v=u-123_4"),
        )
        assertNull(CoverContentProvider.extractCoverVersionToken(null))
        assertNull(CoverContentProvider.extractCoverVersionToken("/api/books/book-1/cover"))
        assertNull(CoverContentProvider.extractCoverVersionToken("/api/books/book-1/cover?v="))
        assertEquals(
            "safe99",
            CoverContentProvider.extractCoverVersionToken("/api/books/book-1/cover?v=safe/99?"),
        )
    }

    @Test
    fun `cacheFileFor includes version token when present`() {
        val cacheDir = File("/tmp/test-cache")
        val unversioned = CoverContentProvider.cacheFileFor(cacheDir, "book-1", 512, null)
        val versioned = CoverContentProvider.cacheFileFor(cacheDir, "book-1", 512, "hash42")

        assertEquals("book-1_512.img", unversioned.name)
        assertEquals("book-1_512_hash42.img", versioned.name)
    }

    @Test
    fun `invalidateCacheForBook removes all cached files for target book only`() {
        val tempDir = createTempDirectory("cover-cache-test").toFile()
        try {
            val f1 = CoverContentProvider.cacheFileFor(tempDir, "book-1", 512, null)
            val f2 = CoverContentProvider.cacheFileFor(tempDir, "book-1", 512, "v1")
            val other = CoverContentProvider.cacheFileFor(tempDir, "book-2", 512, "v1")

            f1.parentFile?.mkdirs()
            f1.writeBytes(byteArrayOf(1))
            f2.writeBytes(byteArrayOf(2))
            other.writeBytes(byteArrayOf(3))

            CoverContentProvider.invalidateCacheForBook(tempDir, "book-1")

            assertFalse(f1.exists())
            assertFalse(f2.exists())
            assertTrue(other.exists())
        } finally {
            tempDir.deleteRecursively()
        }
    }

    @Test
    fun `cache files are isolated per serverId and clearCacheForServer cleans only target server`() {
        val tempDir = createTempDirectory("cover-server-cache-test").toFile()
        try {
            val prodFile = CoverContentProvider.cacheFileFor(tempDir, "book-1", 512, "v1", serverId = "prod")
            val devFile = CoverContentProvider.cacheFileFor(tempDir, "book-1", 512, "v1", serverId = "dev")

            prodFile.parentFile?.mkdirs()
            devFile.parentFile?.mkdirs()
            prodFile.writeBytes(byteArrayOf(1, 2))
            devFile.writeBytes(byteArrayOf(3, 4))

            assertTrue(prodFile.exists())
            assertTrue(devFile.exists())

            CoverContentProvider.clearCacheForServer(tempDir, "dev")

            assertTrue(prodFile.exists())
            assertFalse(devFile.exists())
        } finally {
            tempDir.deleteRecursively()
        }
    }
}
