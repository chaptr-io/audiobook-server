package com.audiobookserver.app.data

import java.io.File
import java.util.UUID

/**
 * Atomic file write helpers using a unique sibling `.tmp` file + `renameTo` with `copyTo` fallback
 * for filesystems where cross-entry atomic rename can fail.
 */
object FileAtomics {
    fun writeBytesAtomically(target: File, bytes: ByteArray) {
        target.parentFile?.mkdirs()
        val tmp = File(target.parentFile, "${target.name}.${UUID.randomUUID()}.tmp")
        try {
            tmp.writeBytes(bytes)
            if (!tmp.renameTo(target)) {
                tmp.copyTo(target, overwrite = true)
            }
        } finally {
            if (tmp.exists()) {
                tmp.delete()
            }
        }
    }

    fun writeTextAtomically(target: File, text: String) {
        writeBytesAtomically(target, text.toByteArray(Charsets.UTF_8))
    }
}
