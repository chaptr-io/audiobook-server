package com.audiobookserver.app.ui

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WebViewLinkPolicyTest {

    @Test
    fun `external http and https links open in external browser`() {
        assertTrue(
            shouldOpenInExternalBrowser(
                targetUrl = "https://www.audible.com/pd/B001",
                serverUrl = "https://books.example.com",
                isForMainFrame = true,
            ),
        )
        assertTrue(
            shouldOpenInExternalBrowser(
                targetUrl = "https://www.goodreads.com/search?q=test",
                serverUrl = "https://books.example.com",
                isForMainFrame = true,
            ),
        )
        assertTrue(
            shouldOpenInExternalBrowser(
                targetUrl = "http://example.org/page",
                serverUrl = "https://books.example.com",
                isForMainFrame = true,
            ),
        )
    }

    @Test
    fun `same-origin urls stay in webview`() {
        assertFalse(
            shouldOpenInExternalBrowser(
                targetUrl = "https://books.example.com/books/123?tab=chapters#top",
                serverUrl = "https://books.example.com",
                isForMainFrame = true,
            ),
        )
        assertFalse(
            shouldOpenInExternalBrowser(
                targetUrl = "HTTPS://BOOKS.EXAMPLE.COM:443/book/1",
                serverUrl = "https://books.example.com",
                isForMainFrame = true,
            ),
        )
        assertFalse(
            shouldOpenInExternalBrowser(
                targetUrl = "http://192.168.1.50:3000/api/books/1/cover",
                serverUrl = "http://192.168.1.50:3000",
                isForMainFrame = true,
            ),
        )
        assertFalse(
            shouldOpenInExternalBrowser(
                targetUrl = "http://books.local:80/library",
                serverUrl = "http://books.local",
                isForMainFrame = true,
            ),
        )
    }

    @Test
    fun `same host with different port opens in external browser`() {
        assertTrue(
            shouldOpenInExternalBrowser(
                targetUrl = "http://192.168.1.50:8080/other",
                serverUrl = "http://192.168.1.50:3000",
                isForMainFrame = true,
            ),
        )
    }

    @Test
    fun `standard http to https upgrade on same host stays in webview`() {
        assertFalse(
            shouldOpenInExternalBrowser(
                targetUrl = "https://books.example.com/login",
                serverUrl = "http://books.example.com",
                isForMainFrame = true,
            ),
        )
    }

    @Test
    fun `https to http downgrade on same host opens in external browser`() {
        assertTrue(
            shouldOpenInExternalBrowser(
                targetUrl = "http://books.example.com/page",
                serverUrl = "https://books.example.com",
                isForMainFrame = true,
            ),
        )
    }

    @Test
    fun `subframe requests stay in webview`() {
        assertFalse(
            shouldOpenInExternalBrowser(
                targetUrl = "https://www.audible.com/pd/B001",
                serverUrl = "https://books.example.com",
                isForMainFrame = false,
            ),
        )
    }

    @Test
    fun `non-http schemes and invalid or blank urls stay in webview`() {
        assertFalse(
            shouldOpenInExternalBrowser(
                targetUrl = "about:blank",
                serverUrl = "https://books.example.com",
                isForMainFrame = true,
            ),
        )
        assertFalse(
            shouldOpenInExternalBrowser(
                targetUrl = "javascript:void(0)",
                serverUrl = "https://books.example.com",
                isForMainFrame = true,
            ),
        )
        assertFalse(
            shouldOpenInExternalBrowser(
                targetUrl = "blob:https://books.example.com/123",
                serverUrl = "https://books.example.com",
                isForMainFrame = true,
            ),
        )
        assertFalse(
            shouldOpenInExternalBrowser(
                targetUrl = "data:text/html,hi",
                serverUrl = "https://books.example.com",
                isForMainFrame = true,
            ),
        )
        assertFalse(
            shouldOpenInExternalBrowser(
                targetUrl = null,
                serverUrl = "https://books.example.com",
                isForMainFrame = true,
            ),
        )
        assertFalse(
            shouldOpenInExternalBrowser(
                targetUrl = "   ",
                serverUrl = "https://books.example.com",
                isForMainFrame = true,
            ),
        )
        assertFalse(
            shouldOpenInExternalBrowser(
                targetUrl = "https://[invalid",
                serverUrl = "https://books.example.com",
                isForMainFrame = true,
            ),
        )
        assertFalse(
            shouldOpenInExternalBrowser(
                targetUrl = "https://www.audible.com/pd/B001",
                serverUrl = null,
                isForMainFrame = true,
            ),
        )
        assertFalse(
            shouldOpenInExternalBrowser(
                targetUrl = "https://www.audible.com/pd/B001",
                serverUrl = "",
                isForMainFrame = true,
            ),
        )
    }

    @Test
    fun `allows same-origin blob subframe urls and blocks untrusted or main-frame blob urls`() {
        assertTrue(
            isTrustedBlobSubframeUrl(
                targetUrl = "blob:https://books.example.com/1234-5678",
                serverUrl = "https://books.example.com",
                isForMainFrame = false,
            ),
        )
        assertFalse(
            isTrustedBlobSubframeUrl(
                targetUrl = "blob:https://books.example.com/1234-5678",
                serverUrl = "https://books.example.com",
                isForMainFrame = true,
            ),
        )
        assertFalse(
            isTrustedBlobSubframeUrl(
                targetUrl = "blob:https://evil.example.com/1234-5678",
                serverUrl = "https://books.example.com",
                isForMainFrame = false,
            ),
        )
        assertFalse(
            isTrustedBlobSubframeUrl(
                targetUrl = "blob:null/1234-5678",
                serverUrl = "https://books.example.com",
                isForMainFrame = false,
            ),
        )
    }
}
