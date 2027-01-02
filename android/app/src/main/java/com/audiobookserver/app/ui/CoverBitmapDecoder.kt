package com.audiobookserver.app.ui

import android.graphics.Bitmap
import android.graphics.BitmapFactory

/**
 * Shared cover bitmap downsampling helpers to keep decoded bitmaps bounded in memory.
 */
object CoverBitmapDecoder {
    fun computeSampleSize(width: Int, height: Int, maxDimPx: Int): Int {
        if (width <= 0 || height <= 0 || maxDimPx <= 0) return 1
        var sample = 1
        val maxSide = maxOf(width, height)
        while (maxSide / (sample * 2) >= maxDimPx) {
            sample *= 2
        }
        return sample
    }

    fun decodeDownsampledFile(
        path: String,
        maxDimPx: Int,
        config: Bitmap.Config = Bitmap.Config.RGB_565,
    ): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(path, bounds)
        val opts = BitmapFactory.Options().apply {
            inSampleSize = computeSampleSize(bounds.outWidth, bounds.outHeight, maxDimPx)
            inPreferredConfig = config
        }
        return BitmapFactory.decodeFile(path, opts)
    }

    fun decodeDownsampledBytes(
        bytes: ByteArray,
        maxDimPx: Int,
        config: Bitmap.Config = Bitmap.Config.RGB_565,
    ): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        val opts = BitmapFactory.Options().apply {
            inSampleSize = computeSampleSize(bounds.outWidth, bounds.outHeight, maxDimPx)
            inPreferredConfig = config
        }
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
    }
}
