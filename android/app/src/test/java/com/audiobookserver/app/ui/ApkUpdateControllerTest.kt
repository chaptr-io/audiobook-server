package com.audiobookserver.app.ui

import android.content.Intent
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import io.mockk.mockk
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ApkUpdateControllerTest {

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
}
