package com.audiobookserver.app.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import com.audiobookserver.app.AudiobookApplication
import com.audiobookserver.app.R
import com.audiobookserver.app.data.CoverContentProvider
import com.audiobookserver.app.data.LastPlayedSnapshot
import com.audiobookserver.app.data.ServerConfigStore
import com.audiobookserver.app.media.AudiobookMediaService
import com.audiobookserver.app.ui.MainActivity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import kotlin.math.abs
import kotlin.math.roundToInt

object NowPlayingWidget {

    suspend fun updateAllWidgets(context: Context) {
        val appContext = context.applicationContext
        val app = appContext as? AudiobookApplication ?: return
        val appWidgetManager = AppWidgetManager.getInstance(appContext)
        val appWidgetIds = appWidgetManager.getAppWidgetIds(
            ComponentName(appContext, NowPlayingWidgetReceiver::class.java),
        )
        if (appWidgetIds.isEmpty()) return

        val lastPlayed = app.serverConfigStore.lastPlayed
        val rewindSec = app.serverConfigStore.rewindSec
        val playbackState = AudiobookMediaService.widgetPlaybackStateFlow.value
        val isPlaying = playbackState.bookId != null && playbackState.isPlaying
        val isLandscape = appContext.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE

        val coverBitmap = lastPlayed?.let {
            loadOrFetchCover(appContext, app, it.bookId, it.coverVersion)
        }

        for (appWidgetId in appWidgetIds) {
            val options = appWidgetManager.getAppWidgetOptions(appWidgetId)
            val views = buildRemoteViews(
                context = appContext,
                options = options,
                lastPlayed = lastPlayed,
                isPlaying = isPlaying,
                coverBitmap = coverBitmap,
                rewindSec = rewindSec,
                isLandscape = isLandscape,
            )
            appWidgetManager.updateAppWidget(appWidgetId, views)
        }
    }

    private fun buildRemoteViews(
        context: Context,
        options: Bundle?,
        lastPlayed: LastPlayedSnapshot?,
        isPlaying: Boolean,
        coverBitmap: Bitmap?,
        rewindSec: Int,
        isLandscape: Boolean,
    ): RemoteViews {
        val openAppPi = createOpenAppPendingIntent(context)

        if (lastPlayed == null) {
            return RemoteViews(context.packageName, R.layout.widget_now_playing_empty).apply {
                setOnClickPendingIntent(android.R.id.background, openAppPi)
            }
        }

        val (widthDp, heightDp) = resolveWidgetDimensionsDp(
            minWidthDp = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0) ?: 0,
            maxWidthDp = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, 0) ?: 0,
            minHeightDp = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0) ?: 0,
            maxHeightDp = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0) ?: 0,
            isLandscape = isLandscape,
        )
        val croppedCover = coverBitmap?.let { centerCropCoverBitmap(it, widthDp, heightDp) }

        val rewindPi = createActionPendingIntent(context, NowPlayingWidgetReceiver.ACTION_REWIND, 1)
        val togglePlayPi = createActionPendingIntent(context, NowPlayingWidgetReceiver.ACTION_TOGGLE_PLAY, 2)

        return RemoteViews(context.packageName, R.layout.widget_now_playing).apply {
            setOnClickPendingIntent(android.R.id.background, openAppPi)
            setOnClickPendingIntent(R.id.widget_rewind_button, rewindPi)
            setOnClickPendingIntent(R.id.widget_play_pause_button, togglePlayPi)

            if (croppedCover != null) {
                setImageViewBitmap(R.id.widget_cover_image, croppedCover)
                setContentDescription(R.id.widget_cover_image, lastPlayed.title)
                setViewVisibility(R.id.widget_cover_image, View.VISIBLE)
                setViewVisibility(R.id.widget_cover_fallback, View.GONE)
            } else {
                setContentDescription(R.id.widget_fallback_icon, lastPlayed.title)
                setViewVisibility(R.id.widget_cover_image, View.GONE)
                setViewVisibility(R.id.widget_cover_fallback, View.VISIBLE)
            }

            setTextViewText(R.id.widget_rewind_label, "$rewindSec s")
            setContentDescription(R.id.widget_rewind_icon, "Rewind ${rewindSec}s")

            setImageViewResource(
                R.id.widget_play_pause_icon,
                if (isPlaying) R.drawable.ic_widget_pause else R.drawable.ic_widget_play,
            )
            setContentDescription(
                R.id.widget_play_pause_icon,
                if (isPlaying) "Pause" else "Play",
            )
        }
    }

    private fun createOpenAppPendingIntent(context: Context): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_CLEAR_TOP or
                Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        return PendingIntent.getActivity(
            context,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun createActionPendingIntent(context: Context, action: String, requestCode: Int): PendingIntent {
        val intent = Intent(context, NowPlayingWidgetReceiver::class.java).apply {
            this.action = action
        }
        return PendingIntent.getBroadcast(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    internal suspend fun ensureCoverCached(
        context: Context,
        app: AudiobookApplication,
        bookId: String,
        coverVersion: String?,
    ): File? = withContext(Dispatchers.IO) {
        val localCover = app.downloadStore.getLocalCoverFile(bookId)
        if (localCover != null && localCover.exists() && localCover.length() > 0L) {
            return@withContext localCover
        }
        val activeServerId = app.serverConfigStore.activeServerId
            ?: ServerConfigStore.DEFAULT_SERVER_ID
        val file = CoverContentProvider.cacheFileFor(
            context.cacheDir,
            bookId,
            512,
            coverVersion,
            serverId = activeServerId,
        )
        if (!file.exists() || file.length() == 0L) {
            val bytes = runCatching {
                withTimeoutOrNull(CoverContentProvider.COVER_FETCH_TIMEOUT_MS) {
                    app.apiClient.fetchCoverBytes(bookId, 512)
                }
            }.getOrNull()
            if (bytes != null && bytes.isNotEmpty()) {
                runCatching {
                    file.parentFile?.mkdirs()
                    val tmp = File(file.parentFile, "${file.name}.tmp")
                    tmp.writeBytes(bytes)
                    tmp.renameTo(file)
                    CoverContentProvider.pruneOtherVersions(
                        context.cacheDir,
                        bookId,
                        512,
                        file.name,
                        serverId = activeServerId,
                    )
                }
            }
        }
        if (file.exists() && file.length() > 0L) file else null
    }

    private suspend fun loadOrFetchCover(
        context: Context,
        app: AudiobookApplication,
        bookId: String,
        coverVersion: String?,
    ): Bitmap? = withContext(Dispatchers.IO) {
        val file = ensureCoverCached(context, app, bookId, coverVersion) ?: return@withContext null
        runCatching {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.absolutePath, bounds)
            val opts = BitmapFactory.Options().apply {
                inSampleSize = computeSampleSize(bounds.outWidth, bounds.outHeight, MAX_DECODE_DIMENSION_PX)
            }
            BitmapFactory.decodeFile(file.absolutePath, opts)
        }.getOrNull()
    }
}

internal data class CropRect(val left: Int, val top: Int, val width: Int, val height: Int)

internal const val MAX_WIDGET_COVER_PX = 384
internal const val MAX_DECODE_DIMENSION_PX = 768
internal const val DEFAULT_WIDGET_WIDTH_DP = 250f
internal const val DEFAULT_WIDGET_HEIGHT_DP = 64f

internal fun resolveWidgetDimensionsDp(
    minWidthDp: Int,
    maxWidthDp: Int,
    minHeightDp: Int,
    maxHeightDp: Int,
    isLandscape: Boolean,
): Pair<Float, Float> {
    val rawWidth = if (isLandscape) {
        maxWidthDp.takeIf { it > 0 } ?: minWidthDp
    } else {
        minWidthDp.takeIf { it > 0 } ?: maxWidthDp
    }
    val rawHeight = if (isLandscape) {
        minHeightDp.takeIf { it > 0 } ?: maxHeightDp
    } else {
        maxHeightDp.takeIf { it > 0 } ?: minHeightDp
    }
    val width = if (rawWidth > 0) rawWidth.toFloat() else DEFAULT_WIDGET_WIDTH_DP
    val height = if (rawHeight > 0) rawHeight.toFloat() else DEFAULT_WIDGET_HEIGHT_DP
    return width to height
}

internal fun computeSampleSize(
    srcWidth: Int,
    srcHeight: Int,
    maxDimension: Int = MAX_DECODE_DIMENSION_PX,
): Int {
    if (srcWidth <= 0 || srcHeight <= 0 || maxDimension <= 0) return 1
    var sampleSize = 1
    var halfW = srcWidth / 2
    var halfH = srcHeight / 2
    while (halfW >= maxDimension && halfH >= maxDimension) {
        sampleSize *= 2
        halfW /= 2
        halfH /= 2
    }
    return sampleSize
}

internal fun computeCenterCropRect(
    srcWidth: Int,
    srcHeight: Int,
    targetWidth: Float,
    targetHeight: Float,
): CropRect? {
    if (srcWidth <= 0 || srcHeight <= 0) return null
    if (!targetWidth.isFinite() || !targetHeight.isFinite() || targetWidth <= 0f || targetHeight <= 0f) {
        return null
    }
    val srcAspect = srcWidth.toFloat() / srcHeight.toFloat()
    val targetAspect = targetWidth / targetHeight
    if (abs(srcAspect - targetAspect) / targetAspect < 0.01f) {
        return CropRect(0, 0, srcWidth, srcHeight)
    }
    return if (srcAspect > targetAspect) {
        val cropWidth = (srcHeight * targetAspect).roundToInt().coerceIn(1, srcWidth)
        CropRect(left = (srcWidth - cropWidth) / 2, top = 0, width = cropWidth, height = srcHeight)
    } else {
        val cropHeight = (srcWidth / targetAspect).roundToInt().coerceIn(1, srcHeight)
        CropRect(left = 0, top = (srcHeight - cropHeight) / 2, width = srcWidth, height = cropHeight)
    }
}

internal fun computeScaledDimensions(
    width: Int,
    height: Int,
    maxDimension: Int = MAX_WIDGET_COVER_PX,
): Pair<Int, Int> {
    if (width <= 0 || height <= 0 || maxDimension <= 0) return width to height
    val longest = maxOf(width, height)
    if (longest <= maxDimension) return width to height
    val scale = maxDimension.toFloat() / longest.toFloat()
    val scaledW = (width * scale).roundToInt().coerceAtLeast(1)
    val scaledH = (height * scale).roundToInt().coerceAtLeast(1)
    return scaledW to scaledH
}

private fun centerCropCoverBitmap(source: Bitmap, targetWidthDp: Float, targetHeightDp: Float): Bitmap {
    val rect = computeCenterCropRect(
        srcWidth = source.width,
        srcHeight = source.height,
        targetWidth = targetWidthDp,
        targetHeight = targetHeightDp,
    ) ?: return source
    val cropped = if (rect.left == 0 && rect.top == 0 && rect.width == source.width && rect.height == source.height) {
        source
    } else {
        runCatching {
            Bitmap.createBitmap(source, rect.left, rect.top, rect.width, rect.height)
        }.getOrDefault(source)
    }
    val (targetW, targetH) = computeScaledDimensions(cropped.width, cropped.height)
    if (targetW == cropped.width && targetH == cropped.height) {
        return cropped
    }
    val scaled = runCatching {
        Bitmap.createScaledBitmap(cropped, targetW, targetH, true)
    }.getOrDefault(cropped)
    if (cropped !== source && scaled !== cropped && !cropped.isRecycled) {
        cropped.recycle()
    }
    return scaled
}
