package com.audiobookserver.app.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PlaybackRecoveryManagerTest {

    @Test
    fun `onError follows backoff schedule and arms network recovery after exhaustion`() {
        val manager = PlaybackRecoveryManager(backoffMs = listOf(100L, 200L, 400L))

        assertEquals(100L, manager.onError(trackIndex = 2, positionMs = 45_000L, shouldPlay = true, isRecoverable = true))
        assertEquals(1, manager.attemptCount)
        assertTrue(manager.waitingForNetwork)
        assertEquals(RecoveryTarget(2, 45_000L, true), manager.savedTarget)

        assertEquals(200L, manager.onError(trackIndex = 2, positionMs = 45_000L, shouldPlay = true, isRecoverable = true))
        assertEquals(2, manager.attemptCount)

        assertEquals(400L, manager.onError(trackIndex = 2, positionMs = 45_000L, shouldPlay = true, isRecoverable = true))
        assertEquals(3, manager.attemptCount)

        // Exhausted retries -> returns null, but keeps waitingForNetwork = true
        assertNull(manager.onError(trackIndex = 2, positionMs = 45_000L, shouldPlay = true, isRecoverable = true))
        assertTrue(manager.waitingForNetwork)
        assertEquals(RecoveryTarget(2, 45_000L, true), manager.savedTarget)
    }

    @Test
    fun `consecutive error with zero position preserves original track and position`() {
        val manager = PlaybackRecoveryManager(backoffMs = listOf(100L, 200L))

        assertEquals(100L, manager.onError(trackIndex = 3, positionMs = 123_456L, shouldPlay = true, isRecoverable = true))
        assertEquals(200L, manager.onError(trackIndex = 0, positionMs = 0L, shouldPlay = false, isRecoverable = true))

        assertEquals(RecoveryTarget(3, 123_456L, true), manager.savedTarget)
    }

    @Test
    fun `non-recoverable error resets state and does not arm network recovery`() {
        val manager = PlaybackRecoveryManager()

        assertNull(manager.onError(trackIndex = 1, positionMs = 10_000L, shouldPlay = true, isRecoverable = false))
        assertFalse(manager.waitingForNetwork)
        assertNull(manager.savedTarget)
        assertEquals(0, manager.attemptCount)
        assertNull(manager.consumeNetworkRecovery())
    }

    @Test
    fun `consumeNetworkRecovery resets attempt count and returns saved target`() {
        val manager = PlaybackRecoveryManager(backoffMs = listOf(100L))
        assertEquals(100L, manager.onError(trackIndex = 0, positionMs = 50_000L, shouldPlay = true, isRecoverable = true))
        assertNull(manager.onError(trackIndex = 0, positionMs = 50_000L, shouldPlay = true, isRecoverable = true))

        val target = manager.consumeNetworkRecovery()
        assertNotNull(target)
        assertEquals(RecoveryTarget(0, 50_000L, true), target)
        assertEquals(0, manager.attemptCount)
    }

    @Test
    fun `reset clears all recovery state`() {
        val manager = PlaybackRecoveryManager()
        manager.onError(trackIndex = 1, positionMs = 20_000L, shouldPlay = true, isRecoverable = true)

        manager.reset()
        assertFalse(manager.waitingForNetwork)
        assertNull(manager.savedTarget)
        assertEquals(0, manager.attemptCount)
        assertNull(manager.consumeNetworkRecovery())
    }

    @Test
    fun `isRecoverableErrorCode classifies IO and timeout codes as recoverable`() {
        assertTrue(isRecoverableErrorCode(2001)) // ERROR_CODE_IO_NETWORK_CONNECTION_FAILED
        assertTrue(isRecoverableErrorCode(2002)) // ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT
        assertTrue(isRecoverableErrorCode(2004)) // ERROR_CODE_IO_BAD_HTTP_STATUS
        assertTrue(isRecoverableErrorCode(1002)) // ERROR_CODE_TIMEOUT
        assertFalse(isRecoverableErrorCode(4001)) // ERROR_CODE_DECODER_INIT_FAILED
        assertFalse(isRecoverableErrorCode(3001)) // ERROR_CODE_PARSING_CONTAINER_MALFORMED
    }
}
