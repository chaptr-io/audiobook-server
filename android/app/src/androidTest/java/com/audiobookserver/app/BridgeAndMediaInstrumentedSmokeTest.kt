package com.audiobookserver.app

import android.net.Uri
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.audiobookserver.app.data.CoverContentProvider
import com.audiobookserver.app.media.SpeechAudioProcessor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Minimal instrumented smoke suite targeting real Android runtime boundaries that JVM unit
 * tests cannot exercise:
 * 1. Chromium WebView @JavascriptInterface binding & evaluateJavascript round-trip
 * 2. ExoPlayer initialization with SpeechAudioProcessor wired into DefaultAudioSink
 * 3. CoverContentProvider ContentResolver MIME type & read-only enforcement
 */
@OptIn(UnstableApi::class)
@RunWith(AndroidJUnit4::class)
class BridgeAndMediaInstrumentedSmokeTest {

    private class SmokeBridge {
        @JavascriptInterface
        fun isAndroid(): Boolean = true

        @JavascriptInterface
        fun echo(input: String): String = "native:$input"
    }

    @Test
    fun webViewBindsJavascriptInterfaceAndEvaluatesRoundTrip() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val resultRef = AtomicReference<String?>(null)
        val latch = CountDownLatch(1)

        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            val webView = WebView(context)
            webView.settings.javaScriptEnabled = true
            webView.addJavascriptInterface(SmokeBridge(), "AudiobookNative")
            webView.loadDataWithBaseURL(
                "https://books.example.com/",
                "<html><body>smoke</body></html>",
                "text/html",
                "utf-8",
                null,
            )
            webView.postDelayed(
                {
                    webView.evaluateJavascript(
                        "(function(){ return window.AudiobookNative ? window.AudiobookNative.echo('ok') : 'missing'; })()",
                    ) { value ->
                        resultRef.set(value)
                        webView.destroy()
                        latch.countDown()
                    }
                },
                300L,
            )
        }

        assertTrue("Timed out waiting for WebView evaluateJavascript", latch.await(10, TimeUnit.SECONDS))
        assertEquals("\"native:ok\"", resultRef.get())
    }

    @Test
    fun exoPlayerInitializesWithSpeechAudioProcessorAudioSink() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val processor = SpeechAudioProcessor()
        val createdRef = AtomicReference<ExoPlayer?>(null)

        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            val renderersFactory = object : DefaultRenderersFactory(context) {
                override fun buildAudioSink(
                    context: android.content.Context,
                    enableFloatOutput: Boolean,
                    enableAudioTrackPlaybackParams: Boolean,
                ): AudioSink = DefaultAudioSink.Builder(context)
                    .setAudioProcessors(arrayOf(processor))
                    .build()
            }
            val player = ExoPlayer.Builder(context, renderersFactory)
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(C.USAGE_MEDIA)
                        .setContentType(C.AUDIO_CONTENT_TYPE_SPEECH)
                        .build(),
                    false,
                )
                .build()
            createdRef.set(player)
            player.release()
        }

        assertNotNull(createdRef.get())
    }

    @Test
    fun coverContentProviderResolvesMimeTypeAndRejectsTraversal() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val uri = Uri.parse("content://${CoverContentProvider.AUTHORITY}/book/missing-book-id")
        val mime = context.contentResolver.getType(uri)
        assertEquals("image/jpeg", mime)

        val traversalUri = Uri.parse("content://${CoverContentProvider.AUTHORITY}/book/..%2Fsecret")
        val pfd = runCatching { context.contentResolver.openFileDescriptor(traversalUri, "r") }.getOrNull()
        assertNull(pfd)
    }
}
