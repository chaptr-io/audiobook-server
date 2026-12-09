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

    @Test
    fun `enforceCacheLimits evicts oldest files by lastModified to honor file count and byte caps`() {
        val tempDir = createTempDirectory("cover-lru-cache-test").toFile()
        try {
            val f1 = CoverContentProvider.cacheFileFor(tempDir, "book-1", 512, "v1", serverId = "srv")
            val f2 = CoverContentProvider.cacheFileFor(tempDir, "book-2", 512, "v1", serverId = "srv")
            val f3 = CoverContentProvider.cacheFileFor(tempDir, "book-3", 512, "v1", serverId = "srv")
            val f4 = CoverContentProvider.cacheFileFor(tempDir, "book-4", 512, "v1", serverId = "srv")

            f1.parentFile?.mkdirs()
            f1.writeBytes(ByteArray(100))
            f2.writeBytes(ByteArray(100))
            f3.writeBytes(ByteArray(100))
            f4.writeBytes(ByteArray(100))

            f1.setLastModified(1_000L)
            f2.setLastModified(2_000L)
            f3.setLastModified(3_000L)
            f4.setLastModified(4_000L)

            // Cap to 2 files -> evicts f1 and f2 (oldest)
            CoverContentProvider.enforceCacheLimits(
                cacheDir = tempDir,
                serverId = "srv",
                keepFileName = f4.name,
                maxFiles = 2,
                maxBytes = 10_000L,
            )

            assertFalse(f1.exists())
            assertFalse(f2.exists())
            assertTrue(f3.exists())
            assertTrue(f4.exists())

            // Cap to 150 bytes -> evicts f3, keeps f4
            CoverContentProvider.enforceCacheLimits(
                cacheDir = tempDir,
                serverId = "srv",
                keepFileName = f4.name,
                maxFiles = 10,
                maxBytes = 150L,
            )

            assertFalse(f3.exists())
            assertTrue(f4.exists())
        } finally {
            tempDir.deleteRecursively()
        }
    }
}
