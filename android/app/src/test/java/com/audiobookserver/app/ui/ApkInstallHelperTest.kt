package com.audiobookserver.app.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class ApkInstallHelperTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun `decideApkInstallAction handles permission and foreground state combinations`() {
        assertEquals(
            ApkInstallAction.LAUNCH_INSTALLER,
            decideApkInstallAction(canRequestPackageInstalls = true, isActivityForeground = true),
        )
        assertEquals(
            ApkInstallAction.REQUEST_UNKNOWN_SOURCES_PERMISSION,
            decideApkInstallAction(canRequestPackageInstalls = false, isActivityForeground = true),
        )
        assertEquals(
            ApkInstallAction.DEFER_UNTIL_RESUME,
            decideApkInstallAction(canRequestPackageInstalls = true, isActivityForeground = false),
        )
        assertEquals(
            ApkInstallAction.DEFER_UNTIL_RESUME,
            decideApkInstallAction(canRequestPackageInstalls = false, isActivityForeground = false),
        )
    }

    @Test
    fun `pruneStaleApkFiles removes old apks and preserves non-apks and kept file`() {
        val dir = tempFolder.newFolder("downloads")
        val oldApkLower = File(dir, "audiobook-server-v1.28.apk").apply { writeText("old1") }
        val oldApkUpper = File(dir, "audiobook-server-v1.29.APK").apply { writeText("old2") }
        val keptApk = File(dir, "audiobook-server-v1.30.apk").apply { writeText("keep") }
        val otherFile = File(dir, "notes.txt").apply { writeText("keep-txt") }
        val subDir = File(dir, "nested.apk").apply { mkdirs() }

        val deletedCount = pruneStaleApkFiles(dir, keepFileName = "audiobook-server-v1.30.apk")

        assertEquals(2, deletedCount)
        assertEquals(false, oldApkLower.exists())
        assertEquals(false, oldApkUpper.exists())
        assertEquals(true, keptApk.exists())
        assertEquals(true, otherFile.exists())
        assertEquals(true, subDir.exists())
        assertEquals(0, pruneStaleApkFiles(null))
        assertEquals(0, pruneStaleApkFiles(File(dir, "missing")))
    }

    @Test
    fun `ApkDownloadTracker tracks and consumes download entries once`() {
        val tracker = ApkDownloadTracker()
        val file = File("/tmp/audiobook-server-v1.30.apk")

        tracker.track(downloadId = 42L, filename = "audiobook-server-v1.30.apk", localFile = file)
        assertEquals(1, tracker.size())

        val consumed = tracker.consume(42L)
        assertEquals("audiobook-server-v1.30.apk", consumed?.filename)
        assertEquals(file, consumed?.localFile)
        assertEquals(0, tracker.size())
        assertNull(tracker.consume(42L))
        assertNull(tracker.consume(999L))

        tracker.track(downloadId = 7L, filename = "a.apk", localFile = null)
        tracker.clear()
        assertEquals(0, tracker.size())
    }

    @Test
    fun `verifyApkIdentity requires matching package name and signing certificate digest`() {
        val certA = setOf("a1b2c3")
        val certB = setOf("d4e5f6")

        assertEquals(
            true,
            verifyApkIdentity(
                archivePackageName = "com.audiobookserver.app",
                expectedPackageName = "com.audiobookserver.app",
                archiveCertDigests = certA,
                installedCertDigests = certA,
            ),
        )
        assertEquals(
            false,
            verifyApkIdentity(
                archivePackageName = "com.evil.spoof",
                expectedPackageName = "com.audiobookserver.app",
                archiveCertDigests = certA,
                installedCertDigests = certA,
            ),
        )
        assertEquals(
            false,
            verifyApkIdentity(
                archivePackageName = "com.audiobookserver.app",
                expectedPackageName = "com.audiobookserver.app",
                archiveCertDigests = certB,
                installedCertDigests = certA,
            ),
        )
        assertEquals(
            false,
            verifyApkIdentity(
                archivePackageName = null,
                expectedPackageName = "com.audiobookserver.app",
                archiveCertDigests = certA,
                installedCertDigests = certA,
            ),
        )
        assertEquals(
            false,
            verifyApkIdentity(
                archivePackageName = "com.audiobookserver.app",
                expectedPackageName = "com.audiobookserver.app",
                archiveCertDigests = emptySet(),
                installedCertDigests = certA,
            ),
        )
    }
}
