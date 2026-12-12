package com.audiobookserver.app.ui

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ServerSetupUrlWarningTest {

    @Test
    fun `warns for public cleartext HTTP URLs`() {
        assertTrue(isPublicCleartextHttpUrl("http://books.example.com"))
        assertTrue(isPublicCleartextHttpUrl("http://203.0.113.10:3000"))
    }

    @Test
    fun `does not warn for HTTPS or local LAN and Tailscale HTTP URLs`() {
        assertFalse(isPublicCleartextHttpUrl("https://books.example.com"))
        assertFalse(isPublicCleartextHttpUrl("http://localhost:3000"))
        assertFalse(isPublicCleartextHttpUrl("http://127.0.0.1:3000"))
        assertFalse(isPublicCleartextHttpUrl("http://192.168.1.50:3000"))
        assertFalse(isPublicCleartextHttpUrl("http://10.0.0.5:3000"))
        assertFalse(isPublicCleartextHttpUrl("http://172.16.0.5:3000"))
        assertFalse(isPublicCleartextHttpUrl("http://100.100.100.100:3000"))
        assertFalse(isPublicCleartextHttpUrl("http://nas.local:3000"))
    }
}
