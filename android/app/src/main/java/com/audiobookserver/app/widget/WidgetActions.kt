package com.audiobookserver.app.widget

import android.content.ComponentName
import android.content.Context
import android.os.Bundle
import android.util.Log
import androidx.media3.session.MediaController
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionToken
import com.audiobookserver.app.data.suspendRunCatching
import com.audiobookserver.app.media.AudiobookMediaService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.guava.await
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

private const val WIDGET_COMMAND_TIMEOUT_MS = 7_000L

internal suspend fun sendWidgetServiceCommand(context: Context, action: String) {
    val appContext = context.applicationContext
    val token = SessionToken(appContext, ComponentName(appContext, AudiobookMediaService::class.java))
    suspendRunCatching {
        withTimeoutOrNull(WIDGET_COMMAND_TIMEOUT_MS) {
            val controller = withContext(Dispatchers.Main) {
                MediaController.Builder(appContext, token).buildAsync().await()
            }
            try {
                withContext(Dispatchers.Main) {
                    controller.sendCustomCommand(SessionCommand(action, Bundle.EMPTY), Bundle.EMPTY).await()
                }
            } finally {
                withContext(NonCancellable + Dispatchers.Main) {
                    controller.release()
                }
            }
        }
    }.onFailure {
        Log.e("WidgetActions", "Failed to send widget command $action", it)
    }
}
