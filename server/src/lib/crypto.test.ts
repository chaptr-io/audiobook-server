import { describe, expect, it } from 'bun:test';
import { decryptSecret, encryptSecret } from './crypto';

describe('crypto secret encryption', () => {
  const masterSecret = 'super-secret-jwt-key-with-plenty-of-entropy-12345';

  it('round-trips a secret with AES-256-GCM and produces distinct ciphertexts per call', () => {
    const token = 'hc_pat_example_secret_token_987654321';
    const enc1 = encryptSecret(token, masterSecret, 'hardcover-token');
    const enc2 = encryptSecret(token, masterSecret, 'hardcover-token');

    expect(enc1).not.toBe(token);
    expect(enc1).not.toContain('example_secret');
    expect(enc1).not.toBe(enc2); // random IV

    expect(decryptSecret(enc1, masterSecret, 'hardcover-token')).toBe(token);
    expect(decryptSecret(enc2, masterSecret, 'hardcover-token')).toBe(token);
  });

  it('rejects decryption with the wrong key or purpose', () => {
    const enc = encryptSecret('my-token', masterSecret, 'hardcover-token');
    expect(() => decryptSecret(enc, 'different-master-secret', 'hardcover-token')).toThrow();
    expect(() => decryptSecret(enc, masterSecret, 'other-purpose')).toThrow();
  });

  it('rejects tampered ciphertext or invalid format', () => {
    const enc = encryptSecret('my-token', masterSecret, 'hardcover-token');
    const parts = enc.split(':');
    const tampered = `${parts[0]}:${parts[1]}:${parts[2]}:AAAA${parts[3]!.slice(4)}`;
    expect(() => decryptSecret(tampered, masterSecret, 'hardcover-token')).toThrow();
    expect(() => decryptSecret('invalid-format', masterSecret, 'hardcover-token')).toThrow();
  });
});
