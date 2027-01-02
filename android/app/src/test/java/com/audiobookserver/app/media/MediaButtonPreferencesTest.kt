package com.audiobookserver.app.media

import android.content.Context
import android.view.KeyEvent
import androidx.media3.common.Player
import androidx.media3.session.CommandButton
import androidx.media3.session.MediaSession
import com.audiobookserver.app.R
import com.google.common.primitives.ImmutableIntArray
import io.mockk.every
import io.mockk.mockk
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class MediaButtonPreferencesTest {

    @Test
    fun `buildMediaButtonPreferences places only rewind and forward in back and forward slots`() {
        val buttons = AudiobookMediaService.buildMediaButtonPreferences(
            rewindSec = 15,
            forwardSec = 30,
        )

        assertEquals(2, buttons.size)
        assertEquals(
            listOf(
                AudiobookMediaService.CMD_REWIND,
                AudiobookMediaService.CMD_FORWARD,
            ),
            buttons.map { it.sessionCommand?.customAction },
        )

        val rewind = buttons[0]
        assertEquals(ImmutableIntArray.of(CommandButton.SLOT_BACK), rewind.slots)
        assertEquals("Rewind 15s", rewind.displayName.toString())
        assertEquals(R.drawable.ic_rewind, rewind.iconResId)

        val forward = buttons[1]
        assertEquals(ImmutableIntArray.of(CommandButton.SLOT_FORWARD), forward.slots)
        assertEquals("Forward 30s", forward.displayName.toString())
        assertEquals(R.drawable.ic_forward, forward.iconResId)
    }

    @Test
    fun `buildMediaButtonPreferences resolves localized labels when context is provided`() {
        val context = mockk<Context>()
        every { context.getString(R.string.media_action_rewind, 15) } returns "Reculer de 15 s"
        every { context.getString(R.string.media_action_forward, 30) } returns "Avancer de 30 s"

        val buttons = AudiobookMediaService.buildMediaButtonPreferences(
            rewindSec = 15,
            forwardSec = 30,
            context = context,
        )

        assertEquals("Reculer de 15 s", buttons[0].displayName.toString())
        assertEquals("Avancer de 30 s", buttons[1].displayName.toString())
    }

    @Test
    fun `removedPlayerCommandsForController strips skip previous and next only for external controllers`() {
        val externalRemoved = AudiobookMediaService.removedPlayerCommandsForController(isInternalController = false)

        assertTrue(externalRemoved.contains(Player.COMMAND_SEEK_TO_PREVIOUS))
        assertTrue(externalRemoved.contains(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM))
        assertTrue(externalRemoved.contains(Player.COMMAND_SEEK_TO_NEXT))
        assertTrue(externalRemoved.contains(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM))

        assertFalse(externalRemoved.contains(Player.COMMAND_SEEK_BACK))
        assertFalse(externalRemoved.contains(Player.COMMAND_SEEK_FORWARD))
        assertFalse(externalRemoved.contains(Player.COMMAND_PLAY_PAUSE))
        assertFalse(externalRemoved.contains(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM))

        val internalRemoved = AudiobookMediaService.removedPlayerCommandsForController(isInternalController = true)
        assertTrue(internalRemoved.isEmpty())
    }

    @Test
    fun `buildAvailablePlayerCommands preserves defaults for internal controller`() {
        val internalCommands = AudiobookMediaService.buildAvailablePlayerCommands(isInternalController = true)
        assertSame(MediaSession.ConnectionResult.DEFAULT_PLAYER_COMMANDS, internalCommands)

        // Ensure external filtering path builds cleanly
        AudiobookMediaService.buildAvailablePlayerCommands(isInternalController = false)
    }

    @Test
    fun `resolveMediaKeyAction maps media previous and rewind to rewind`() {
        assertEquals(
            AudiobookMediaService.MediaKeyAction.REWIND,
            AudiobookMediaService.resolveMediaKeyAction(KeyEvent.KEYCODE_MEDIA_PREVIOUS),
        )
        assertEquals(
            AudiobookMediaService.MediaKeyAction.REWIND,
            AudiobookMediaService.resolveMediaKeyAction(KeyEvent.KEYCODE_MEDIA_REWIND),
        )
        assertTrue(AudiobookMediaService.isHandledMediaKeyCode(KeyEvent.KEYCODE_MEDIA_PREVIOUS))
        assertTrue(AudiobookMediaService.isHandledMediaKeyCode(KeyEvent.KEYCODE_MEDIA_REWIND))
    }

    @Test
    fun `resolveMediaKeyAction maps remaining media keys and rejects unhandled keys`() {
        assertEquals(
            AudiobookMediaService.MediaKeyAction.PLAY_PAUSE,
            AudiobookMediaService.resolveMediaKeyAction(KeyEvent.KEYCODE_HEADSETHOOK),
        )
        assertEquals(
            AudiobookMediaService.MediaKeyAction.PLAY_PAUSE,
            AudiobookMediaService.resolveMediaKeyAction(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE),
        )
        assertEquals(
            AudiobookMediaService.MediaKeyAction.PLAY,
            AudiobookMediaService.resolveMediaKeyAction(KeyEvent.KEYCODE_MEDIA_PLAY),
        )
        assertEquals(
            AudiobookMediaService.MediaKeyAction.PAUSE,
            AudiobookMediaService.resolveMediaKeyAction(KeyEvent.KEYCODE_MEDIA_PAUSE),
        )
        assertEquals(
            AudiobookMediaService.MediaKeyAction.NEXT_CHAPTER,
            AudiobookMediaService.resolveMediaKeyAction(KeyEvent.KEYCODE_MEDIA_NEXT),
        )
        assertEquals(
            AudiobookMediaService.MediaKeyAction.FORWARD,
            AudiobookMediaService.resolveMediaKeyAction(KeyEvent.KEYCODE_MEDIA_FAST_FORWARD),
        )
        assertEquals(
            AudiobookMediaService.MediaKeyAction.STOP,
            AudiobookMediaService.resolveMediaKeyAction(KeyEvent.KEYCODE_MEDIA_STOP),
        )

        assertNull(AudiobookMediaService.resolveMediaKeyAction(KeyEvent.KEYCODE_VOLUME_DOWN))
        assertNull(AudiobookMediaService.resolveMediaKeyAction(KeyEvent.KEYCODE_BACK))
        assertFalse(AudiobookMediaService.isHandledMediaKeyCode(KeyEvent.KEYCODE_VOLUME_DOWN))
        assertFalse(AudiobookMediaService.isHandledMediaKeyCode(KeyEvent.KEYCODE_BACK))
    }
}
