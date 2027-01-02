package com.audiobookserver.app.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.util.Log
import com.audiobookserver.app.data.suspendRunCatching
import com.audiobookserver.app.media.AudiobookMediaService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

class NowPlayingWidgetReceiver : AppWidgetProvider() {

    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            ACTION_TOGGLE_PLAY -> {
                runAsyncBroadcast(context, "toggle play") { appContext ->
                    sendWidgetServiceCommand(appContext, AudiobookMediaService.CMD_RESUME_LAST)
                    WidgetUpdater.requestUpdate(appContext)
                }
                return
            }

            ACTION_REWIND -> {
                runAsyncBroadcast(context, "rewind") { appContext ->
                    sendWidgetServiceCommand(appContext, AudiobookMediaService.CMD_REWIND)
                }
                return
            }

            Intent.ACTION_MY_PACKAGE_REPLACED -> {
                runAsyncBroadcast(context, "package replace") { appContext ->
                    NowPlayingWidget.updateAllWidgets(appContext)
                }
                return
            }
        }
        super.onReceive(context, intent)
    }

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray,
    ) {
        runAsyncBroadcast(context, "onUpdate") { appContext ->
            NowPlayingWidget.updateAllWidgets(appContext)
        }
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle,
    ) {
        runAsyncBroadcast(context, "options changed") { appContext ->
            NowPlayingWidget.updateAllWidgets(appContext)
        }
    }

    private fun runAsyncBroadcast(
        context: Context,
        label: String,
        block: suspend (Context) -> Unit,
    ) {
        val pendingResult = goAsync()
        val appContext = context.applicationContext
        broadcastScope.launch {
            try {
                suspendRunCatching {
                    withTimeoutOrNull(8_000L) {
                        block(appContext)
                    }
                }.onFailure { Log.w(TAG, "Widget $label failed", it) }
            } finally {
                pendingResult.finish()
            }
        }
    }

    companion object {
        private const val TAG = "NowPlayingWidget"
        const val ACTION_TOGGLE_PLAY = "com.audiobookserver.app.widget.ACTION_TOGGLE_PLAY"
        const val ACTION_REWIND = "com.audiobookserver.app.widget.ACTION_REWIND"
        private val broadcastScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    }
}

object WidgetUpdater {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val updates = Channel<Context>(Channel.CONFLATED)

    init {
        scope.launch {
            for (appContext in updates) {
                runCatching {
                    NowPlayingWidget.updateAllWidgets(appContext)
                }.onFailure {
                    Log.w("WidgetUpdater", "Failed to update widget", it)
                }
            }
        }
    }

    fun requestUpdate(context: Context) {
        updates.trySend(context.applicationContext)
    }
}
