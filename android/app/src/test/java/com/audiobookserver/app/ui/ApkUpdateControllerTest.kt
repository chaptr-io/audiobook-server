package com.audiobookserver.app.ui

import android.content.Intent
import android.content.pm.PackageManager
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.lifecycle.Lifecycle
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ApkUpdateControllerTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun `consumePendingApkTarget returns and clears pending path and uri`() {
        val activity = mockk<ComponentActivity>(relaxed = true)
        val launcher = mockk<ActivityResultLauncher<Intent>>(relaxed = true)
        val controller = ApkUpdateController(activity, launcher)

        controller.pendingInstallApkPath = "/tmp/app-debug.apk"
        controller.pendingInstallApkUri = null

        val (file, uri) = controller.consumePendingApkTarget()
        assertEquals("/tmp/app-debug.apk", file?.path)
        assertNull(uri)
        assertNull(controller.pendingInstallApkPath)
        assertNull(controller.pendingInstallApkUri)
    }

    @Test
    fun `clearPendingApkInstall resets both pending fields`() {
        val activity = mockk<ComponentActivity>(relaxed = true)
        val launcher = mockk<ActivityResultLauncher<Intent>>(relaxed = true)
        val controller = ApkUpdateController(activity, launcher)

        controller.pendingInstallApkPath = "/tmp/test.apk"
        controller.pendingInstallApkUri = "content://example/apk"

        controller.clearPendingApkInstall()

        assertNull(controller.pendingInstallApkPath)
        assertNull(controller.pendingInstallApkUri)
    }

    @Test
    fun `deferred background install resumes automatically on onResume`() {
        val pm = mockk<PackageManager>()
        every { pm.canRequestPackageInstalls() } returns true
        val lifecycle = mockk<Lifecycle>()
        every { lifecycle.currentState } returns Lifecycle.State.CREATED andThen Lifecycle.State.RESUMED
        val activity = mockk<ComponentActivity>(relaxed = true) {
            every { packageManager } returns pm
            every { this@mockk.lifecycle } returns lifecycle
        }
        val launcher = mockk<ActivityResultLauncher<Intent>>(relaxed = true)
        val controller = ApkUpdateController(activity, launcher)

        val apk = tempFolder.newFile("deferred.apk").apply { writeText("apk") }
        controller.requestApkInstall(apk, null)

        assertEquals(apk.absolutePath, controller.pendingInstallApkPath)
        verify(exactly = 0) { launcher.launch(any()) }

        // Activity moves to foreground and calls onResume() -> consumes target and proceeds to install
        controller.onResume()

        assertNull(controller.pendingInstallApkPath)
        assertFalse(controller.awaitingUnknownSourcesResult)
    }

    @Test
    fun `unknown sources permission flow stores state on controller and consumes on result`() {
        val pm = mockk<PackageManager>()
        every { pm.canRequestPackageInstalls() } returns false andThen true
        val lifecycle = mockk<Lifecycle>()
        every { lifecycle.currentState } returns Lifecycle.State.RESUMED
        val activity = mockk<ComponentActivity>(relaxed = true) {
            every { packageManager } returns pm
            every { this@mockk.lifecycle } returns lifecycle
        }
        val launcher = mockk<ActivityResultLauncher<Intent>>(relaxed = true)
        val controller = ApkUpdateController(activity, launcher)

        val apk = tempFolder.newFile("perm.apk").apply { writeText("apk") }
        controller.requestApkInstall(apk, null)

        assertTrue(controller.awaitingUnknownSourcesResult)
        assertEquals(apk.absolutePath, controller.pendingInstallApkPath)
        verify(exactly = 1) { launcher.launch(any()) }

        // While awaiting permission, onResume must not clear or re-trigger pending install
        controller.onResume()
        assertEquals(apk.absolutePath, controller.pendingInstallApkPath)
        assertTrue(controller.awaitingUnknownSourcesResult)

        // When permission launcher returns, controller clears flag and consumes pending APK
        controller.onUnknownSourcesPermissionResult()
        assertFalse(controller.awaitingUnknownSourcesResult)
        assertNull(controller.pendingInstallApkPath)
    }

    @Test
    fun `restorePendingInstall preserves target across process recreation and triggers once on onResume`() {
        val pm = mockk<PackageManager>()
        every { pm.canRequestPackageInstalls() } returns true
        val activity = mockk<ComponentActivity>(relaxed = true) {
            every { packageManager } returns pm
        }
        val launcher = mockk<ActivityResultLauncher<Intent>>(relaxed = true)
        val controller = ApkUpdateController(activity, launcher)

        val apk = tempFolder.newFile("restored.apk").apply { writeText("apk") }
        controller.restorePendingInstall(apk.absolutePath, null)

        assertTrue(controller.restoredPendingInstallAfterRestart)
        controller.onResume()

        assertFalse(controller.restoredPendingInstallAfterRestart)
        assertNull(controller.pendingInstallApkPath)
    }
}
