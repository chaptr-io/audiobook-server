import { describe, expect, it } from 'bun:test';
import { decryptAccountJar, encryptAccountJar } from './account-jar';

describe('account-jar', () => {
  it('encrypts and decrypts round-trip and rejects tampered ciphertext or wrong secret', () => {
    const secret = 'test-secret-0123456789abcdef0123456789abcdef';
    const jar = {
      'user-1': { sessionId: 'sess-1', refreshToken: 'tok-1' },
      'user-2': { sessionId: 'sess-2', refreshToken: 'tok-2' },
    };
    const encoded = encryptAccountJar(jar, secret);
    expect(decryptAccountJar(encoded, secret)).toEqual(jar);
    expect(decryptAccountJar(encoded, 'wrong-secret')).toEqual({});
    const tampered = `${encoded.slice(0, -4)}AAAA`;
    expect(decryptAccountJar(tampered, secret)).toEqual({});
  });
});
