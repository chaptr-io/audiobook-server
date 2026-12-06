package com.audiobookserver.app.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WebViewDownloadHelperTest {

    @Test
    fun `isSameOriginHttpDownload matches same origin and default ports`() {
        assertTrue(
            isSameOriginHttpDownload(
                "http://192.168.1.10:3000/api/mobile/android/apk",
                "http://192.168.1.10:3000",
            ),
        )
        assertTrue(
            isSameOriginHttpDownload(
                "https://books.example.com/api/mobile/android/apk",
                "https://books.example.com:443/library",
            ),
        )
        assertTrue(
            isSameOriginHttpDownload(
                "http://books.example.com:80/api/mobile/android/apk",
                "http://books.example.com",
            ),
        )
    }

    @Test
    fun `isSameOriginHttpDownload rejects cross-origin and non-http schemes`() {
        assertFalse(
            isSameOriginHttpDownload(
                "https://evil.example.com/app.apk",
                "https://books.example.com",
            ),
        )
        assertFalse(
            isSameOriginHttpDownload(
                "http://books.example.com:3000/app.apk",
                "https://books.example.com:3000",
            ),
        )
        assertFalse(
            isSameOriginHttpDownload(
                "http://books.example.com:3001/app.apk",
                "http://books.example.com:3000",
            ),
        )
        assertFalse(
            isSameOriginHttpDownload(
                "javascript:alert(1)",
                "https://books.example.com",
            ),
        )
        assertFalse(
            isSameOriginHttpDownload(
                "file:///sdcard/Download/app.apk",
                "https://books.example.com",
            ),
        )
        assertFalse(isSameOriginHttpDownload(null, "https://books.example.com"))
    }

    @Test
    fun `resolveDownloadFilename extracts filename from Content-Disposition`() {
        assertEquals(
            "audiobook-server-v1.27.apk",
            resolveDownloadFilename(
                url = "https://books.example.com/api/mobile/android/apk",
                contentDisposition = """attachment; filename="audiobook-server-v1.27.apk"""",
                mimeType = "application/vnd.android.package-archive",
            ),
        )
        assertEquals(
            "audiobook-server-v1.27.apk",
            resolveDownloadFilename(
                url = "https://books.example.com/api/mobile/android/apk",
                contentDisposition = "attachment; filename=audiobook-server-v1.27.apk",
                mimeType = "application/vnd.android.package-archive",
            ),
        )
        assertEquals(
            "audiobook server v1.27.apk",
            resolveDownloadFilename(
                url = "https://books.example.com/api/mobile/android/apk",
                contentDisposition = "attachment; filename*=UTF-8''audiobook%20server%20v1.27.apk",
                mimeType = "application/vnd.android.package-archive",
            ),
        )
    }

    @Test
    fun `resolveDownloadFilename sanitizes path traversal and enforces apk extension`() {
        assertEquals(
            "evil.apk",
            resolveDownloadFilename(
                url = "https://books.example.com/api/mobile/android/apk",
                contentDisposition = """attachment; filename="../../evil.apk"""",
                mimeType = "application/vnd.android.package-archive",
            ),
        )
        assertEquals(
            "apk.apk",
            resolveDownloadFilename(
                url = "https://books.example.com/api/mobile/android/apk",
                contentDisposition = null,
                mimeType = "application/vnd.android.package-archive",
            ),
        )
        assertEquals(
            "audiobook-server.apk",
            resolveDownloadFilename(
                url = "https://books.example.com/",
                contentDisposition = """attachment; filename=".."""",
                mimeType = "application/vnd.android.package-archive",
            ),
        )
        assertEquals(
            "report.csv",
            resolveDownloadFilename(
                url = "https://books.example.com/export/report.csv",
                contentDisposition = null,
                mimeType = "text/csv",
            ),
        )
    }

    @Test
    fun `isApkDownload detects apk by mime type or resolved filename`() {
        assertTrue(
            isApkDownload(
                url = "https://books.example.com/api/mobile/android/apk",
                contentDisposition = null,
                mimeType = "application/vnd.android.package-archive",
            ),
        )
        assertTrue(
            isApkDownload(
                url = "https://books.example.com/download",
                contentDisposition = """attachment; filename="audiobook-server-v1.30.apk"""",
                mimeType = "application/octet-stream",
            ),
        )
        assertTrue(
            isApkDownload(
                url = "https://books.example.com/releases/APP-DEBUG.APK",
                contentDisposition = null,
                mimeType = null,
            ),
        )
        assertFalse(
            isApkDownload(
                url = "https://books.example.com/export/report.csv",
                contentDisposition = null,
                mimeType = "text/csv",
            ),
        )
        assertFalse(isApkDownload(url = null, contentDisposition = null, mimeType = null))
    }
}
