package com.audiobookserver.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

class AesGcmTokenCipherTest {
    private fun generateTestKey(): SecretKey =
        KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()

    @Test
    fun `encrypt and decrypt round trips unicode tokens`() {
        val key = generateTestKey()
        val aad = "srv_default_access_token"
        val secret = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig-✓"

        val encrypted = AesGcmTokenCipher.encrypt(key, secret, aad)
        assertTrue(encrypted.startsWith("v1:"))
        assertNotEquals(secret, encrypted)

        val decrypted = AesGcmTokenCipher.decrypt(key, encrypted, aad)
        assertEquals(secret, decrypted)
    }

    @Test
    fun `encrypt uses fresh random IV per invocation`() {
        val key = generateTestKey()
        val aad = "srv_default_refresh_token"
        val first = AesGcmTokenCipher.encrypt(key, "same-token", aad)
        val second = AesGcmTokenCipher.encrypt(key, "same-token", aad)

        assertNotEquals(first, second)
        assertEquals("same-token", AesGcmTokenCipher.decrypt(key, first, aad))
        assertEquals("same-token", AesGcmTokenCipher.decrypt(key, second, aad))
    }

    @Test
    fun `decrypt rejects mismatched associated data`() {
        val key = generateTestKey()
        val encrypted = AesGcmTokenCipher.encrypt(key, "secret-value", "srv_a_access_token")

        assertNull(AesGcmTokenCipher.decrypt(key, encrypted, "srv_b_access_token"))
    }

    @Test
    fun `decrypt rejects tampered ciphertext and wrong key`() {
        val key = generateTestKey()
        val otherKey = generateTestKey()
        val aad = "srv_default_access_token"
        val encrypted = AesGcmTokenCipher.encrypt(key, "secret-value", aad)

        assertNull(AesGcmTokenCipher.decrypt(otherKey, encrypted, aad))

        val tampered = encrypted.dropLast(2) + if (encrypted.endsWith("AA")) "BB" else "AA"
        assertNull(AesGcmTokenCipher.decrypt(key, tampered, aad))
    }

    @Test
    fun `decrypt returns null for malformed or unprefixed values`() {
        val key = generateTestKey()
        val aad = "srv_default_access_token"

        assertNull(AesGcmTokenCipher.decrypt(key, "", aad))
        assertNull(AesGcmTokenCipher.decrypt(key, "plaintext", aad))
        assertNull(AesGcmTokenCipher.decrypt(key, "v1:not-valid-base64!!!", aad))
        assertNull(AesGcmTokenCipher.decrypt(key, "v1:AAAA", aad))
    }
}
