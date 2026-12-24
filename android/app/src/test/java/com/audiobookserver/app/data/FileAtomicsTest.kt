package com.audiobookserver.app.data

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class FileAtomicsTest {
    @Test
    fun `writeBytesAtomically creates parent dirs, writes bytes, and leaves no tmp file`() {
        val dir = Files.createTempDirectory("file-atomics-test").toFile()
        try {
            val target = File(dir, "nested/cover.jpg")
            val data = byteArrayOf(1, 2, 3, 4, 5)
            FileAtomics.writeBytesAtomically(target, data)

            assertTrue(target.exists())
            assertArrayEquals(data, target.readBytes())
            assertFalse(File(target.parentFile, "${target.name}.tmp").exists())
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun `writeTextAtomically overwrites existing file cleanly`() {
        val dir = Files.createTempDirectory("file-atomics-text-test").toFile()
        try {
            val target = File(dir, "state.json")
            FileAtomics.writeTextAtomically(target, """{"v":1}""")
            FileAtomics.writeTextAtomically(target, """{"v":2}""")

            assertEquals("""{"v":2}""", target.readText())
            assertFalse(File(dir, "state.json.tmp").exists())
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun `concurrent writeBytesAtomically to same target never throws, corrupts, or leaks tmp files`() {
        val dir = Files.createTempDirectory("file-atomics-concurrent-test").toFile()
        try {
            val target = File(dir, "shared.json")
            val validPayloads = (0 until 16).map { i ->
                """{"writer":$i,"payload":"${"x".repeat(256)}"}"""
            }.toSet()
            val errors = java.util.Collections.synchronizedList(mutableListOf<Throwable>())
            val startLatch = java.util.concurrent.CountDownLatch(1)
            val threads = (0 until 16).map { i ->
                Thread {
                    val payload = """{"writer":$i,"payload":"${"x".repeat(256)}"}"""
                    startLatch.await()
                    repeat(20) {
                        try {
                            FileAtomics.writeTextAtomically(target, payload)
                        } catch (t: Throwable) {
                            errors.add(t)
                        }
                    }
                }
            }
            threads.forEach { it.start() }
            startLatch.countDown()
            threads.forEach { it.join() }

            assertTrue("Expected no errors, got: $errors", errors.isEmpty())
            assertTrue(target.exists())
            assertTrue(
                "Final content should be one complete payload, got: ${target.readText()}",
                target.readText() in validPayloads,
            )
            val leftoverTmps = dir.listFiles { f -> f.name.endsWith(".tmp") }.orEmpty()
            assertEquals("Expected no leftover .tmp files", 0, leftoverTmps.size)
        } finally {
            dir.deleteRecursively()
        }
    }
}
