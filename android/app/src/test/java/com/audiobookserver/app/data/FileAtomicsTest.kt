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
}
