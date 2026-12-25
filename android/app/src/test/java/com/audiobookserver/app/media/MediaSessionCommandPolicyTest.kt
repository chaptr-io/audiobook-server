package com.audiobookserver.app.media

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MediaSessionCommandPolicyTest {

    @Test
    fun `external controllers are allowed only transport custom commands`() {
        val allowedExternal = listOf(
            AudiobookMediaService.CMD_REWIND,
            AudiobookMediaService.CMD_FORWARD,
            AudiobookMediaService.CMD_PREV_CHAPTER,
            AudiobookMediaService.CMD_NEXT_CHAPTER,
            AudiobookMediaService.CMD_CYCLE_SPEED,
        )
        for (cmd in allowedExternal) {
            assertTrue("Expected $cmd to be allowed for external controller", isCustomCommandAllowedForController(cmd, isInternalController = false))
        }
    }

    @Test
    fun `external controllers are denied internal mutating custom commands`() {
        val internalOnly = listOf(
            AudiobookMediaService.CMD_PLAY_BOOK,
            AudiobookMediaService.CMD_UPDATE_PREFS,
            AudiobookMediaService.CMD_DISMISS_BOOKS_WITHOUT_SYNC,
            AudiobookMediaService.CMD_APPLY_REMOTE_PROGRESS,
            AudiobookMediaService.CMD_SYNC_REMOTE_PROGRESS,
            AudiobookMediaService.CMD_SET_VOLUME_BOOST,
            AudiobookMediaService.CMD_SET_AUDIO_EQ,
            AudiobookMediaService.CMD_REFRESH_BOOK_METADATA,
            AudiobookMediaService.CMD_CLOSE_PLAYER,
        )
        for (cmd in internalOnly) {
            assertFalse("Expected $cmd to be denied for external controller", isCustomCommandAllowedForController(cmd, isInternalController = false))
            assertTrue("Expected $cmd to be allowed for internal controller", isCustomCommandAllowedForController(cmd, isInternalController = true))
        }
    }

    @Test
    fun `isInternalMediaController accepts only matching app package and UID and rejects root uid 0`() {
        val appPackage = "com.audiobookserver.app"
        val appUid = 10234

        assertTrue(
            isInternalMediaController(
                controllerPackage = appPackage,
                controllerUid = appUid,
                appPackage = appPackage,
                appUid = appUid,
            )
        )

        // Regression for Finding #19: LEGACY_CONTROLLER_INTERFACE_VERSION == 0 (Linux root UID) must NOT be trusted
        assertFalse(
            isInternalMediaController(
                controllerPackage = appPackage,
                controllerUid = 0,
                appPackage = appPackage,
                appUid = appUid,
            )
        )
        assertFalse(
            isInternalMediaController(
                controllerPackage = appPackage,
                controllerUid = -1,
                appPackage = appPackage,
                appUid = appUid,
            )
        )
        assertFalse(
            isInternalMediaController(
                controllerPackage = appPackage,
                controllerUid = appUid + 1,
                appPackage = appPackage,
                appUid = appUid,
            )
        )
        assertFalse(
            isInternalMediaController(
                controllerPackage = "com.google.android.projection.gearhead",
                controllerUid = appUid,
                appPackage = appPackage,
                appUid = appUid,
            )
        )
    }
}
