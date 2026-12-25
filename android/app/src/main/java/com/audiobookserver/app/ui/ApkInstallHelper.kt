package com.audiobookserver.app.ui

import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.net.Uri
import android.os.Build
import android.provider.Settings
import java.io.File
import java.security.MessageDigest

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

internal fun verifyApkIdentity(
    archivePackageName: String?,
    expectedPackageName: String,
    archiveCertDigests: Set<String>,
    installedCertDigests: Set<String>,
): Boolean {
    if (archivePackageName.isNullOrBlank() || archivePackageName != expectedPackageName) {
        return false
    }
    if (archiveCertDigests.isEmpty() || installedCertDigests.isEmpty()) {
        return false
    }
    return archiveCertDigests.any { it in installedCertDigests }
}

private fun sha256Hex(bytes: ByteArray): String {
    val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
    return digest.joinToString("") { "%02x".format(it) }
}

@Suppress("DEPRECATION")
private fun extractCertDigests(packageInfo: PackageInfo?): Set<String> {
    if (packageInfo == null) return emptySet()
    val signatures: Array<Signature>? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        val signingInfo = packageInfo.signingInfo
        if (signingInfo == null) {
            null
        } else if (signingInfo.hasMultipleSigners()) {
            signingInfo.apkContentsSigners
        } else {
            signingInfo.signingCertificateHistory
        }
    } else {
        packageInfo.signatures
    }
    return signatures?.map { sha256Hex(it.toByteArray()) }?.toSet() ?: emptySet()
}

@Suppress("DEPRECATION")
internal fun isDownloadedApkTrusted(
    packageManager: PackageManager,
    apkFile: File,
    expectedPackageName: String,
): Boolean {
    if (!apkFile.exists() || !apkFile.isFile || apkFile.length() <= 0L) return false
    val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        PackageManager.GET_SIGNING_CERTIFICATES
    } else {
        PackageManager.GET_SIGNATURES
    }
    val archiveInfo = runCatching {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            packageManager.getPackageArchiveInfo(
                apkFile.absolutePath,
                PackageManager.PackageInfoFlags.of(flags.toLong()),
            )
        } else {
            packageManager.getPackageArchiveInfo(apkFile.absolutePath, flags)
        }
    }.getOrNull() ?: return false

    val installedInfo = runCatching {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            packageManager.getPackageInfo(
                expectedPackageName,
                PackageManager.PackageInfoFlags.of(flags.toLong()),
            )
        } else {
            packageManager.getPackageInfo(expectedPackageName, flags)
        }
    }.getOrNull() ?: return false

    return verifyApkIdentity(
        archivePackageName = archiveInfo.packageName,
        expectedPackageName = expectedPackageName,
        archiveCertDigests = extractCertDigests(archiveInfo),
        installedCertDigests = extractCertDigests(installedInfo),
    )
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
    fun peek(downloadId: Long): TrackedApkDownload? {
        return tracked[downloadId]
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
