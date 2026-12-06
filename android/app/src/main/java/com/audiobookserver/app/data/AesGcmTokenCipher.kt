package com.audiobookserver.app.data

import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Pure AES-GCM string value cipher using provider-generated random IVs
 * (compatible with AndroidKeyStore's randomized encryption requirement)
 * and key-bound AAD so ciphertext cannot be transplanted across preference keys.
 */
object AesGcmTokenCipher {
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val GCM_TAG_BITS = 128
    private const val GCM_TAG_BYTES = GCM_TAG_BITS / 8
    private const val MIN_IV_BYTES = 12
    private const val MAX_IV_BYTES = 16
    private const val PREFIX_V1 = "v1:"

    fun encrypt(key: SecretKey, plaintext: String, associatedData: String): String {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key)
        cipher.updateAAD(associatedData.toByteArray(Charsets.UTF_8))
        val iv = cipher.iv
        require(iv != null && iv.size in MIN_IV_BYTES..MAX_IV_BYTES) {
            "Unexpected GCM IV length: ${iv?.size}"
        }
        val ciphertext = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
        val payload = ByteArray(1 + iv.size + ciphertext.size)
        payload[0] = iv.size.toByte()
        iv.copyInto(payload, destinationOffset = 1)
        ciphertext.copyInto(payload, destinationOffset = 1 + iv.size)
        return PREFIX_V1 + Base64.getEncoder().encodeToString(payload)
    }

    fun decrypt(key: SecretKey, encoded: String, associatedData: String): String? {
        if (!encoded.startsWith(PREFIX_V1)) return null
        val payload = runCatching {
            Base64.getDecoder().decode(encoded.substring(PREFIX_V1.length))
        }.getOrNull() ?: return null
        if (payload.size < 1 + MIN_IV_BYTES + GCM_TAG_BYTES) return null

        val ivLen = payload[0].toInt() and 0xFF
        if (ivLen !in MIN_IV_BYTES..MAX_IV_BYTES) return null
        if (payload.size < 1 + ivLen + GCM_TAG_BYTES) return null

        val iv = payload.copyOfRange(1, 1 + ivLen)
        val ciphertext = payload.copyOfRange(1 + ivLen, payload.size)

        return runCatching {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(GCM_TAG_BITS, iv))
            cipher.updateAAD(associatedData.toByteArray(Charsets.UTF_8))
            String(cipher.doFinal(ciphertext), Charsets.UTF_8)
        }.getOrNull()
    }
}
