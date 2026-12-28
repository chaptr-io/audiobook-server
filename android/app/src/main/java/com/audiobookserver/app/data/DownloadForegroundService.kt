package com.audiobookserver.app.data

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.audiobookserver.app.AudiobookApplication
import com.audiobookserver.app.R
import com.audiobookserver.app.ui.MainActivity

class DownloadForegroundService : Service() {

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        ensureChannel(this)
        val action = intent?.action

        val title = intent?.getStringExtra(EXTRA_TITLE) ?: "Downloading audiobook"
        val progressPct = intent?.getIntExtra(EXTRA_PROGRESS_PCT, -1) ?: -1
        val detail = intent?.getStringExtra(EXTRA_DETAIL) ?: "Preparing download..."

        val notification = buildNotification(this, title, detail, progressPct)
        val started = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        }.isSuccess
        val shouldStopImmediately = synchronized(stateLock) {
            isForegroundActive = started
            startRequested = false
            val stopNow = action == ACTION_STOP || pendingStopAfterStart
            if (stopNow) {
                pendingStopAfterStart = false
                isForegroundActive = false
            }
            stopNow
        }

        if (shouldStopImmediately) {
            runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
            stopSelf(startId)
        }
        return START_NOT_STICKY
    }

    override fun onTimeout(startId: Int) {
        handleForegroundTimeout(startId)
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        handleForegroundTimeout(startId)
    }

    private fun handleForegroundTimeout(startId: Int) {
        synchronized(stateLock) {
            isForegroundActive = false
            startRequested = false
            pendingStopAfterStart = false
        }
        runCatching {
            (applicationContext as? AudiobookApplication)?.downloadManager?.onForegroundServiceTimeout()
        }
        runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
        stopSelf(startId)
    }

    override fun onDestroy() {
        synchronized(stateLock) {
            isForegroundActive = false
            startRequested = false
            pendingStopAfterStart = false
        }
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL_ID = "audiobook_downloads"
        private const val NOTIFICATION_ID = 4021

        private const val ACTION_UPDATE = "com.audiobookserver.app.DOWNLOAD_UPDATE"
        private const val ACTION_STOP = "com.audiobookserver.app.DOWNLOAD_STOP"
        private const val EXTRA_TITLE = "title"
        private const val EXTRA_DETAIL = "detail"
        private const val EXTRA_PROGRESS_PCT = "progressPct"

        private val stateLock = Any()

        @Volatile
        private var isForegroundActive = false

        @Volatile
        private var startRequested = false

        @Volatile
        private var pendingStopAfterStart = false

        private fun ensureChannel(context: Context) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
                if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                    val channel = NotificationChannel(
                        CHANNEL_ID,
                        context.getString(R.string.download_channel_name),
                        NotificationManager.IMPORTANCE_LOW,
                    ).apply {
                        description = context.getString(R.string.download_channel_description)
                    }
                    nm.createNotificationChannel(channel)
                }
            }
        }

        private fun buildNotification(
            context: Context,
            title: String,
            detail: String,
            progressPct: Int,
        ): Notification {
            val launchIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val pendingIntent = PendingIntent.getActivity(
                context,
                10,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )

            val builder = NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_headphones)
                .setContentTitle(title)
                .setContentText(detail)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setContentIntent(pendingIntent)

            if (progressPct in 0..100) {
                builder.setProgress(100, progressPct, false)
            } else {
                builder.setProgress(0, 0, true)
            }
            return builder.build()
        }

        fun showProgress(context: Context, title: String, detail: String, progressPct: Int) {
            val activeNow: Boolean
            val alreadyStarting: Boolean
            synchronized(stateLock) {
                pendingStopAfterStart = false
                activeNow = isForegroundActive
                alreadyStarting = !activeNow && startRequested
                if (!activeNow && !alreadyStarting) {
                    startRequested = true
                }
            }
            if (activeNow) {
                val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                if (nm != null) {
                    ensureChannel(context)
                    nm.notify(NOTIFICATION_ID, buildNotification(context, title, detail, progressPct))
                    return
                }
            }
            if (alreadyStarting) return

            val intent = Intent(context, DownloadForegroundService::class.java).apply {
                action = ACTION_UPDATE
                putExtra(EXTRA_TITLE, title)
                putExtra(EXTRA_DETAIL, detail)
                putExtra(EXTRA_PROGRESS_PCT, progressPct)
            }
            val launched = runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            }.isSuccess
            if (!launched) {
                synchronized(stateLock) {
                    startRequested = false
                }
            }
        }

        fun stop(context: Context) {
            val shouldStopService: Boolean
            synchronized(stateLock) {
                val wasActive = isForegroundActive
                val wasPendingStart = startRequested
                isForegroundActive = false
                if (wasPendingStart && !wasActive) {
                    // Let onStartCommand call startForeground() first to satisfy Android FGS contract, then stop immediately.
                    pendingStopAfterStart = true
                    return
                }
                pendingStopAfterStart = false
                startRequested = false
                shouldStopService = wasActive
            }
            if (shouldStopService) {
                runCatching {
                    context.stopService(Intent(context, DownloadForegroundService::class.java))
                }
            }
            runCatching {
                (context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager)
                    ?.cancel(NOTIFICATION_ID)
            }
        }
    }
}
