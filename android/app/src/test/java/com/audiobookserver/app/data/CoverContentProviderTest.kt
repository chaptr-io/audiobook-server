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

    @Test
    fun `cache hit does not block on concurrent slow network fetch and duplicate fetches coalesce`() {
        val tempDir = createTempDirectory("cover-concurrency-test").toFile()
        try {
            val cachedFile = CoverContentProvider.cacheFileFor(tempDir, "book-cached", 512, "v1", serverId = "srv")
            cachedFile.parentFile?.mkdirs()
            cachedFile.writeBytes(byteArrayOf(10, 20, 30))

            val slowFetchEntered = java.util.concurrent.CountDownLatch(1)
            val releaseSlowFetch = java.util.concurrent.CountDownLatch(1)
            val slowFetchCalls = java.util.concurrent.atomic.AtomicInteger(0)
            val cachedFetchCalls = java.util.concurrent.atomic.AtomicInteger(0)

            val executor = java.util.concurrent.Executors.newFixedThreadPool(4)
            try {
                // Start a slow uncached cover fetch for book-slow
                val slowFuture1 = executor.submit<File?> {
                    CoverContentProvider.resolveOrFetchCachedCoverFile(
                        cacheDir = tempDir,
                        bookId = "book-slow",
                        width = 512,
                        version = "v1",
                        serverId = "srv",
                    ) {
                        slowFetchCalls.incrementAndGet()
                        slowFetchEntered.countDown()
                        releaseSlowFetch.await(5, java.util.concurrent.TimeUnit.SECONDS)
                        byteArrayOf(1, 2, 3, 4)
                    }
                }

                assertTrue(
                    "Slow fetch should enter network callback",
                    slowFetchEntered.await(2, java.util.concurrent.TimeUnit.SECONDS),
                )

                // A duplicate request for the SAME uncached book must coalesce without starting a second fetch
                val slowFuture2 = executor.submit<File?> {
                    CoverContentProvider.resolveOrFetchCachedCoverFile(
                        cacheDir = tempDir,
                        bookId = "book-slow",
                        width = 512,
                        version = "v1",
                        serverId = "srv",
                    ) {
                        slowFetchCalls.incrementAndGet()
                        byteArrayOf(9, 9, 9)
                    }
                }

                // A cached book hit must return immediately while book-slow is still blocked on network
                val hitFuture = executor.submit<File?> {
                    CoverContentProvider.resolveOrFetchCachedCoverFile(
                        cacheDir = tempDir,
                        bookId = "book-cached",
                        width = 512,
                        version = "v1",
                        serverId = "srv",
                    ) {
                        cachedFetchCalls.incrementAndGet()
                        byteArrayOf(8, 8)
                    }
                }

                val hitFile = hitFuture.get(1, java.util.concurrent.TimeUnit.SECONDS)
                assertEquals(cachedFile.absolutePath, hitFile?.absolutePath)
                assertEquals(0, cachedFetchCalls.get())

                // A DIFFERENT uncached book must also be able to fetch without waiting on book-slow
                val fastUncachedFuture = executor.submit<File?> {
                    CoverContentProvider.resolveOrFetchCachedCoverFile(
                        cacheDir = tempDir,
                        bookId = "book-fast",
                        width = 512,
                        version = "v1",
                        serverId = "srv",
                    ) {
                        byteArrayOf(5, 6, 7)
                    }
                }
                val fastFile = fastUncachedFuture.get(1, java.util.concurrent.TimeUnit.SECONDS)
                assertTrue(fastFile != null && fastFile.exists() && fastFile.length() == 3L)

                // Release slow fetch and verify both coalesced callers get the written file from a single fetch
                releaseSlowFetch.countDown()
                val slowFile1 = slowFuture1.get(2, java.util.concurrent.TimeUnit.SECONDS)
                val slowFile2 = slowFuture2.get(2, java.util.concurrent.TimeUnit.SECONDS)
                assertTrue(slowFile1 != null && slowFile1.exists() && slowFile1.length() == 4L)
                assertEquals(slowFile1?.absolutePath, slowFile2?.absolutePath)
                assertEquals(1, slowFetchCalls.get())
            } finally {
                releaseSlowFetch.countDown()
                executor.shutdownNow()
            }
        } finally {
            tempDir.deleteRecursively()
        }
    }
}
