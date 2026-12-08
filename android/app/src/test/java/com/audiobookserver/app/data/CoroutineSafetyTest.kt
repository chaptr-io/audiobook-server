package com.audiobookserver.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CoroutineSafetyTest {

    @Test
    fun `suspendRunCatching returns success value`() = runTest {
        val result = suspendRunCatching { 42 }
        assertTrue(result.isSuccess)
        assertEquals(42, result.getOrNull())
    }

    @Test
    fun `suspendRunCatching wraps non-cancellation exceptions`() = runTest {
        val result = suspendRunCatching<Int> { throw IllegalStateException("boom") }
        assertTrue(result.isFailure)
        assertEquals("boom", result.exceptionOrNull()?.message)
    }

    @Test(expected = CancellationException::class)
    fun `suspendRunCatching rethrows CancellationException`() = runTest {
        suspendRunCatching { throw CancellationException("cancelled") }
    }
}
