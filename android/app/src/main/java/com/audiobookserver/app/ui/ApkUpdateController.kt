package com.audiobookserver.app.ui

import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.core.content.FileProvider
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import com.audiobookserver.app.BuildConfig
import com.audiobookserver.app.data.ApiClient
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

internal class ApkUpdateController(
    private val activity: ComponentActivity,
    private val unknownSourcesPermissionLauncher: ActivityResultLauncher<Intent>,
) {
    private val prefs by lazy {
        activity.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    }

    var pendingInstallApkPath: String? = null
    var pendingInstallApkUri: String? = null
    var awaitingUnknownSourcesResult: Boolean = false
    var restoredPendingInstallAfterRestart: Boolean = false
    private var activeDownloadJob: Job? = null

    init {
        val persistedPath = runCatching { prefs.getString(KEY_PENDING_APK_PATH, null) }.getOrNull()
        if (!persistedPath.isNullOrBlank() && File(persistedPath).let { it.exists() && it.length() > 0L }) {
            pendingInstallApkPath = persistedPath
            restoredPendingInstallAfterRestart = true
        }
    }

    private fun persistPendingPath(path: String?) {
        runCatching {
            prefs.edit().apply {
                if (path.isNullOrBlank()) {
                    remove(KEY_PENDING_APK_PATH)
                } else {
                    putString(KEY_PENDING_APK_PATH, path)
                }
            }.apply()
        }
    }

    private fun showToast(message: String, duration: Int = Toast.LENGTH_SHORT) {
        Toast.makeText(activity, message, duration)?.show()
    }

    /**
     * Downloads the latest APK via OkHttp (`ApiClient`), honoring Bearer auth, automatic
     * 401 refresh, and user-installed CA certificates, then persists the target path across
     * Activity recreation and launches the signature-verified package installer.
     */
    fun downloadAndInstallApk(apiClient: ApiClient, filename: String = "audiobook-server-update.apk") {
        if (activeDownloadJob?.isActive == true) {
            showToast("APK update download already in progress...")
            return
        }
        val apkDir = activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
        if (apkDir == null) {
            showToast("Storage unavailable for APK download")
            return
        }
        val safeName = filename.substringAfterLast('/').ifBlank { "audiobook-server-update.apk" }
        showToast("Downloading update...")
        activeDownloadJob = activity.lifecycleScope.launch {
            val targetFile = withContext(Dispatchers.IO) {
                pruneStaleApkFiles(apkDir)
                File(apkDir, safeName)
            }
            val result = apiClient.downloadApkToFile(targetFile)
            result.onSuccess { downloaded ->
                persistPendingPath(downloaded.absolutePath)
                requestApkInstall(downloaded, null)
            }.onFailure { err ->
                showToast(
                    err.message?.takeIf { it.isNotBlank() } ?: "Failed to download APK update",
                    Toast.LENGTH_LONG,
                )
            }
        }
    }

    fun handleApkDownloadComplete(downloadId: Long, localFile: File?, filename: String): Boolean {
        val dm = activity.getSystemService(DownloadManager::class.java) ?: return false
        var resolvedLocalUri: String? = null
        val status = runCatching {
            val query = DownloadManager.Query().setFilterById(downloadId)
            dm.query(query)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val idx = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS)
                    val uriIdx = cursor.getColumnIndex(DownloadManager.COLUMN_LOCAL_URI)
                    if (uriIdx >= 0) resolvedLocalUri = cursor.getString(uriIdx)
                    if (idx >= 0) cursor.getInt(idx) else null
                } else {
                    null
                }
            }
        }.getOrNull()

        return when (status) {
            DownloadManager.STATUS_SUCCESSFUL -> {
                val fromLocalUri = resolvedLocalUri
                    ?.let { runCatching { Uri.parse(it) }.getOrNull() }
                    ?.takeIf { it.scheme == "file" }
                    ?.path
                    ?.let { File(it) }
                    ?.takeIf { it.exists() && it.length() > 0L }
                val validFile = localFile?.takeIf { it.exists() && it.length() > 0L } ?: fromLocalUri
                if (validFile != null) {
                    persistPendingPath(validFile.absolutePath)
                    requestApkInstall(validFile, null)
                } else {
                    showToast("Downloaded $filename, but could not locate APK file")
                }
                true
            }

            DownloadManager.STATUS_FAILED -> {
                showToast("Failed to download $filename")
                true
            }

            else -> false
        }
    }

    fun consumePendingApkTarget(): Pair<File?, Uri?> {
        val file = pendingInstallApkPath?.let { File(it) }
        val uri = pendingInstallApkUri?.let { runCatching { Uri.parse(it) }.getOrNull() }
        clearPendingApkInstall()
        return file to uri
    }

    fun clearPendingApkInstall() {
        pendingInstallApkPath = null
        pendingInstallApkUri = null
        restoredPendingInstallAfterRestart = false
        persistPendingPath(null)
    }

    fun restorePendingInstall(path: String?, uri: String?) {
        val effectivePath = path ?: runCatching { prefs.getString(KEY_PENDING_APK_PATH, null) }.getOrNull()
        pendingInstallApkPath = effectivePath
        pendingInstallApkUri = uri
        restoredPendingInstallAfterRestart = effectivePath != null || uri != null
    }

    fun onUnknownSourcesPermissionResult() {
        awaitingUnknownSourcesResult = false
        restoredPendingInstallAfterRestart = false
        val (apkFile, fallbackUri) = consumePendingApkTarget()
        if (activity.packageManager.canRequestPackageInstalls()) {
            launchApkInstaller(apkFile, fallbackUri)
        } else {
            showToast("Install permission not granted")
        }
    }

    fun onResume() {
        if (awaitingUnknownSourcesResult) return
        if (pendingInstallApkPath == null && pendingInstallApkUri == null) {
            val persistedPath = runCatching { prefs.getString(KEY_PENDING_APK_PATH, null) }.getOrNull()
            if (!persistedPath.isNullOrBlank() && File(persistedPath).let { it.exists() && it.length() > 0L }) {
                pendingInstallApkPath = persistedPath
                restoredPendingInstallAfterRestart = true
            } else {
                return
            }
        }
        if (restoredPendingInstallAfterRestart) {
            restoredPendingInstallAfterRestart = false
            val (apkFile, fallbackUri) = consumePendingApkTarget()
            if (activity.packageManager.canRequestPackageInstalls()) {
                launchApkInstaller(apkFile, fallbackUri)
            }
        } else {
            val (apkFile, fallbackUri) = consumePendingApkTarget()
            requestApkInstall(apkFile, fallbackUri)
        }
    }

    fun requestApkInstall(apkFile: File?, fallbackUri: Uri?) {
        val action = decideApkInstallAction(
            canRequestPackageInstalls = activity.packageManager.canRequestPackageInstalls(),
            isActivityForeground = activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED),
        )
        when (action) {
            ApkInstallAction.LAUNCH_INSTALLER -> {
                clearPendingApkInstall()
                launchApkInstaller(apkFile, fallbackUri)
            }

            ApkInstallAction.DEFER_UNTIL_RESUME -> {
                pendingInstallApkPath = apkFile?.absolutePath
                pendingInstallApkUri = fallbackUri?.toString()
                persistPendingPath(apkFile?.absolutePath)
            }

            ApkInstallAction.REQUEST_UNKNOWN_SOURCES_PERMISSION -> {
                pendingInstallApkPath = apkFile?.absolutePath
                pendingInstallApkUri = fallbackUri?.toString()
                persistPendingPath(apkFile?.absolutePath)
                awaitingUnknownSourcesResult = true
                showToast("Allow installing unknown apps to update", Toast.LENGTH_LONG)
                runCatching {
                    unknownSourcesPermissionLauncher.launch(
                        createUnknownAppSourcesSettingsIntent(activity.packageName),
                    )
                }.onFailure {
                    awaitingUnknownSourcesResult = false
                    clearPendingApkInstall()
                    showToast("Unable to open install permission settings")
                }
            }
        }
    }

    fun launchApkInstaller(apkFile: File?, @Suppress("UNUSED_PARAMETER") fallbackUri: Uri?) {
        if (apkFile == null || !apkFile.exists() || apkFile.length() <= 0L) {
            showToast("Unable to verify downloaded APK")
            return
        }
        val scope = runCatching { activity.lifecycleScope }.getOrNull()
        if (scope != null) {
            scope.launch {
                val trusted = withContext(Dispatchers.IO) {
                    isDownloadedApkTrusted(activity.packageManager, apkFile, BuildConfig.APPLICATION_ID)
                }
                finishApkInstallAfterTrustCheck(apkFile, trusted)
            }
        } else {
            val trusted = isDownloadedApkTrusted(activity.packageManager, apkFile, BuildConfig.APPLICATION_ID)
            finishApkInstallAfterTrustCheck(apkFile, trusted)
        }
    }

    private fun finishApkInstallAfterTrustCheck(apkFile: File, trusted: Boolean) {
        if (!trusted) {
            runCatching { apkFile.delete() }
            showToast("Blocked APK install: package or signature verification failed", Toast.LENGTH_LONG)
            return
        }
        val apkUri = runCatching {
            FileProvider.getUriForFile(
                activity,
                "${BuildConfig.APPLICATION_ID}.fileprovider",
                apkFile,
            )
        }.getOrNull()
        if (apkUri == null) {
            showToast("Unable to open downloaded APK")
            return
        }
        runCatching {
            activity.startActivity(createApkInstallIntent(apkUri))
        }.onFailure {
            showToast("Unable to launch package installer")
        }
    }

    companion object {
        private const val PREFS_NAME = "apk_update_prefs"
        private const val KEY_PENDING_APK_PATH = "pending_apk_path"
    }
}
