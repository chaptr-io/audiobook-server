package com.audiobookserver.app.ui

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NativePlayerRestorePolicyTest {

    @Test
    fun `shouldCollapseExpandedPlayer preserves expanded state while paused service is restoring`() {
        assertFalse(
            shouldCollapseExpandedPlayer(
                bookId = null,
                miniPlayerOpen = true,
                playerExpanded = true,
            ),
        )
    }

    @Test
    fun `shouldCollapseExpandedPlayer collapses when player was explicitly closed`() {
        assertTrue(
            shouldCollapseExpandedPlayer(
                bookId = null,
                miniPlayerOpen = false,
                playerExpanded = true,
            ),
        )
    }

    @Test
    fun `shouldCollapseExpandedPlayer stays false when a book is active`() {
        assertFalse(
            shouldCollapseExpandedPlayer(
                bookId = "book-123",
                miniPlayerOpen = false,
                playerExpanded = true,
            ),
        )
    }

    @Test
    fun `shouldCollapseExpandedPlayer stays false when player is already collapsed`() {
        assertFalse(
            shouldCollapseExpandedPlayer(
                bookId = null,
                miniPlayerOpen = false,
                playerExpanded = false,
            ),
        )
    }

    @Test
    fun `shouldShowOnlineOverlay hides overlay while expanded player waits for book restore`() {
        assertFalse(
            shouldShowOnlineOverlay(
                needsComposeOverlay = false,
                playerExpanded = true,
                hasActiveBook = false,
                moreSheetOpen = false,
            ),
        )
    }

    @Test
    fun `shouldShowOnlineOverlay shows overlay once expanded player has active book`() {
        assertTrue(
            shouldShowOnlineOverlay(
                needsComposeOverlay = false,
                playerExpanded = true,
                hasActiveBook = true,
                moreSheetOpen = false,
            ),
        )
    }

    @Test
    fun `shouldShowOnlineOverlay still shows more sheet when no book is active`() {
        assertTrue(
            shouldShowOnlineOverlay(
                needsComposeOverlay = false,
                playerExpanded = false,
                hasActiveBook = false,
                moreSheetOpen = true,
            ),
        )
    }

    @Test
    fun `shouldShowOnlineOverlay hides when compose overlay is active`() {
        assertFalse(
            shouldShowOnlineOverlay(
                needsComposeOverlay = true,
                playerExpanded = true,
                hasActiveBook = true,
                moreSheetOpen = true,
            ),
        )
    }

    @Test
    fun `shouldPreserveTransientPlayerState preserves cached book and cover while paused service restores`() {
        assertTrue(
            shouldPreserveTransientPlayerState(
                incomingBookId = null,
                miniPlayerOpen = true,
                currentBookId = "book-123",
            ),
        )
    }

    @Test
    fun `shouldPreserveTransientPlayerState clears when player was explicitly closed`() {
        assertFalse(
            shouldPreserveTransientPlayerState(
                incomingBookId = null,
                miniPlayerOpen = false,
                currentBookId = "book-123",
            ),
        )
    }

    @Test
    fun `shouldPreserveTransientPlayerState applies incoming active book immediately`() {
        assertFalse(
            shouldPreserveTransientPlayerState(
                incomingBookId = "book-123",
                miniPlayerOpen = true,
                currentBookId = "book-123",
            ),
        )
    }

    @Test
    fun `shouldPreserveTransientPlayerState does not preserve when no book was loaded`() {
        assertFalse(
            shouldPreserveTransientPlayerState(
                incomingBookId = null,
                miniPlayerOpen = true,
                currentBookId = null,
            ),
        )
    }
}
