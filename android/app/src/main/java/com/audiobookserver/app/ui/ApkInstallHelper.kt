package com.audiobookserver.app.ui

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import java.io.File

internal enum class ApkInstallAction {
    LAUNCH_INSTALLER,
    REQUEST_UNKNOWN_SOURCES_PERMISSION,
    DEFER_UNTIL_RESUME,
}

internal fun decideApkInstallAction(
    canRequestPackageInstalls: Boolean,
    isActivityForeground: Boolean,
): ApkInstallAction {
    if (!isActivityForeground) return ApkInstallAction.DEFER_UNTIL_RESUME
    if (!canRequestPackageInstalls) return ApkInstallAction.REQUEST_UNKNOWN_SOURCES_PERMISSION
    return ApkInstallAction.LAUNCH_INSTALLER
}

internal fun createApkInstallIntent(apkUri: Uri): Intent {
    return Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(apkUri, APK_MIME_TYPE)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}

internal fun createUnknownAppSourcesSettingsIntent(packageName: String): Intent {
    return Intent(
        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
        Uri.parse("package:$packageName"),
    )
}

internal fun pruneStaleApkFiles(directory: File?, keepFileName: String? = null): Int {
    if (directory == null || !directory.exists() || !directory.isDirectory) return 0
    val files = directory.listFiles() ?: return 0
    var deleted = 0
    for (file in files) {
        if (!file.isFile) continue
        if (!file.name.endsWith(".apk", ignoreCase = true)) continue
        if (keepFileName != null && file.name == keepFileName) continue
        if (file.delete()) {
            deleted++
        }
    }
    return deleted
}

internal data class TrackedApkDownload(
    val filename: String,
    val localFile: File?,
)

internal class ApkDownloadTracker {
    private val tracked = mutableMapOf<Long, TrackedApkDownload>()

    @Synchronized
    fun track(downloadId: Long, filename: String, localFile: File?) {
        tracked[downloadId] = TrackedApkDownload(filename = filename, localFile = localFile)
    }

    @Synchronized
    fun consume(downloadId: Long): TrackedApkDownload? {
        return tracked.remove(downloadId)
    }

    @Synchronized
    fun clear() {
        tracked.clear()
    }

    @Synchronized
    fun size(): Int = tracked.size
}
