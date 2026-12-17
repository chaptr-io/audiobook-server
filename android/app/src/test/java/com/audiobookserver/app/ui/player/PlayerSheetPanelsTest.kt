package com.audiobookserver.app.ui.player

import com.audiobookserver.app.ui.OfflineSheetPanel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlayerSheetPanelsTest {

    @Test
    fun modalPanelsAreClassifiedAsModalDialogs() {
        val modalPanels = setOf(
            OfflineSheetPanel.SPEED,
            OfflineSheetPanel.HISTORY,
            OfflineSheetPanel.SLEEP,
            OfflineSheetPanel.BOOKMARKS,
            OfflineSheetPanel.CHAPTERS,
            OfflineSheetPanel.DOWNLOAD_CANCEL,
            OfflineSheetPanel.DOWNLOAD_REMOVE,
        )
        for (panel in modalPanels) {
            assertTrue("Expected $panel to be a modal dialog", panel.isModalDialog)
        }
        assertEquals(modalPanels, OfflineSheetPanel.entries.filter { it.isModalDialog }.toSet())
    }

    @Test
    fun fullScreenPanelsAreNotModalDialogs() {
        val fullScreenPanels = setOf(
            OfflineSheetPanel.BOOST,
            OfflineSheetPanel.SETTINGS,
            OfflineSheetPanel.FILE_INFO,
        )
        for (panel in fullScreenPanels) {
            assertFalse("Expected $panel to be a full-screen overlay", panel.isModalDialog)
        }
        assertEquals(fullScreenPanels, OfflineSheetPanel.entries.filterNot { it.isModalDialog }.toSet())
    }
}
