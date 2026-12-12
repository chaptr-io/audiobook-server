package com.audiobookserver.app.media

import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

data class LocalAudioMetadata(
    val mimeType: String? = null,
    val codec: String? = null,
    val bitrate: Int? = null,
    val sampleRate: Int? = null,
    val channels: Int? = null,
    val durationSec: Double? = null,
    val sizeBytes: Long? = null,
)

object LocalAudioInspector {
    suspend fun inspect(filePath: String?): LocalAudioMetadata? {
        if (filePath.isNullOrBlank()) return null
        return withContext(Dispatchers.IO) {
            val file = File(filePath)
            if (!file.exists() || !file.isFile) return@withContext null

            var mimeType: String? = null
            var codec: String? = null
            var bitrate: Int? = null
            var sampleRate: Int? = null
            var channels: Int? = null
            var durationSec: Double? = null
            val sizeBytes = file.length().takeIf { it > 0L }

            val extractor = MediaExtractor()
            try {
                extractor.setDataSource(file.absolutePath)
                for (i in 0 until extractor.trackCount) {
                    val format = extractor.getTrackFormat(i)
                    val mime = format.getString(MediaFormat.KEY_MIME) ?: continue
                    if (!mime.startsWith("audio/")) continue

                    mimeType = mime
                    codec = codecLabelFromMime(mime)
                    if (format.containsKey(MediaFormat.KEY_BIT_RATE)) {
                        bitrate = format.getInteger(MediaFormat.KEY_BIT_RATE).takeIf { it > 0 }
                    }
                    if (format.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                        sampleRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE).takeIf { it > 0 }
                    }
                    if (format.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                        channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT).takeIf { it > 0 }
                    }
                    if (format.containsKey(MediaFormat.KEY_DURATION)) {
                        val us = format.getLong(MediaFormat.KEY_DURATION)
                        if (us > 0L) durationSec = us / 1_000_000.0
                    }
                    break
                }
            } catch (_: Throwable) {
                // Fall through to retriever / partial metadata
            } finally {
                runCatching { extractor.release() }
            }

            if (bitrate == null || durationSec == null) {
                val retriever = MediaMetadataRetriever()
                try {
                    retriever.setDataSource(file.absolutePath)
                    if (bitrate == null) {
                        bitrate = retriever
                            .extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITRATE)
                            ?.toIntOrNull()
                            ?.takeIf { it > 0 }
                    }
                    if (durationSec == null) {
                        durationSec = retriever
                            .extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
                            ?.toLongOrNull()
                            ?.takeIf { it > 0L }
                            ?.div(1000.0)
                    }
                } catch (_: Throwable) {
                    // Ignore retriever errors on unsupported containers
                } finally {
                    runCatching { retriever.release() }
                }
            }

            LocalAudioMetadata(
                mimeType = mimeType,
                codec = codec,
                bitrate = bitrate,
                sampleRate = sampleRate,
                channels = channels,
                durationSec = durationSec,
                sizeBytes = sizeBytes,
            )
        }
    }

    internal fun codecLabelFromMime(mime: String?): String? {
        if (mime.isNullOrBlank()) return null
        return when (mime.lowercase()) {
            "audio/mp4a-latm" -> "AAC"
            "audio/mpeg" -> "MP3"
            "audio/opus" -> "OPUS"
            "audio/vorbis" -> "VORBIS"
            "audio/flac" -> "FLAC"
            "audio/raw" -> "PCM"
            "audio/ac3" -> "AC3"
            "audio/eac3" -> "EAC3"
            else -> mime.substringAfter('/').uppercase().ifBlank { null }
        }
    }
}
