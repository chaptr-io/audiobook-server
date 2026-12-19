package com.audiobookserver.app.data

import java.io.File

/**
 * Atomic file write helpers using a sibling `.tmp` file + `renameTo` with `copyTo` fallback
 * for filesystems where cross-entry atomic rename can fail.
 */
object FileAtomics {
    fun writeBytesAtomically(target: File, bytes: ByteArray) {
        target.parentFile?.mkdirs()
        val tmp = File(target.parentFile, "${target.name}.tmp")
        tmp.writeBytes(bytes)
        if (!tmp.renameTo(target)) {
            tmp.copyTo(target, overwrite = true)
            tmp.delete()
        }
    }

    fun writeTextAtomically(target: File, text: String) {
        writeBytesAtomically(target, text.toByteArray(Charsets.UTF_8))
    }
}
