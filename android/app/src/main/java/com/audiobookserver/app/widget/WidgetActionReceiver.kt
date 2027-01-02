package com.audiobookserver.app.widget

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import com.audiobookserver.app.data.suspendRunCatching
import com.audiobookserver.app.media.AudiobookMediaService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

class WidgetActionReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            NowPlayingWidgetReceiver.ACTION_TOGGLE_PLAY -> {
                runAsyncBroadcast(context, "toggle play") { appContext ->
                    sendWidgetServiceCommand(appContext, AudiobookMediaService.CMD_RESUME_LAST)
                    WidgetUpdater.requestUpdate(appContext)
                }
            }

            NowPlayingWidgetReceiver.ACTION_REWIND -> {
                runAsyncBroadcast(context, "rewind") { appContext ->
                    sendWidgetServiceCommand(appContext, AudiobookMediaService.CMD_REWIND)
                }
            }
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
        private const val TAG = "WidgetActionReceiver"
        private val broadcastScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    }
}
