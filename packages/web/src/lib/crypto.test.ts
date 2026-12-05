import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import nodeCrypto from 'crypto';
import { encrypt, decrypt, isLegacy, reencryptIfLegacy } from './crypto';

const SECRET = 'test-secret-for-vectors';
const PLAINTEXT = 'sk-ant-test-0123456789';

// Fixed vectors, shared with packages/agent/src/crypto.test.ts so both packages agree on the format.
const LEGACY_VECTOR = '00112233445566778899aabbccddeeff:7b120d9127af946b7f7e72d787b12f397dd29a4fa8332d4a3e765ba36ea3128b';
const V2_VECTOR = 'v2:AQIDBAUGBwgJCgsM6wIpOFAs1uzZ6rZZ4F2_RkxmDSvmvcobRLqw0of_qJaA-GbWAxk';

describe('crypto', () => {
  beforeEach(() => {
    vi.stubEnv('AUTH_SECRET', SECRET);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('round-trips in the v2 format', () => {
    const enc = encrypt(PLAINTEXT);
    expect(enc.startsWith('v2:')).toBe(true);
    expect(isLegacy(enc)).toBe(false);
    expect(decrypt(enc)).toBe(PLAINTEXT);
  });

  it('uses a fresh IV each time', () => {
    expect(encrypt(PLAINTEXT)).not.toBe(encrypt(PLAINTEXT));
  });

  it('decrypts the fixed v2 vector', () => {
    expect(decrypt(V2_VECTOR)).toBe(PLAINTEXT);
  });

  it('decrypts the legacy AES-256-CBC format', () => {
    expect(isLegacy(LEGACY_VECTOR)).toBe(true);
    expect(decrypt(LEGACY_VECTOR)).toBe(PLAINTEXT);
  });

  it('rejects tampered v2 ciphertexts', () => {
    const raw = Buffer.from(encrypt(PLAINTEXT).slice(3), 'base64url');
    raw[14] ^= 0x01;
    expect(() => decrypt('v2:' + raw.toString('base64url'))).toThrow();
  });

  it('rejects a v2 ciphertext under the wrong secret', () => {
    const enc = encrypt(PLAINTEXT);
    vi.stubEnv('AUTH_SECRET', 'other-secret');
    expect(() => decrypt(enc)).toThrow();
  });

  it('rejects unknown formats', () => {
    expect(() => decrypt('not-a-ciphertext')).toThrow('Unrecognized ciphertext format');
    expect(() => decrypt('v2:')).toThrow();
  });

  it('does not use the legacy sha256(AUTH_SECRET) key for v2', () => {
    const raw = Buffer.from(V2_VECTOR.slice(3), 'base64url');
    const d = nodeCrypto.createDecipheriv('aes-256-gcm', nodeCrypto.createHash('sha256').update(SECRET).digest(), raw.subarray(0, 12));
    d.setAAD(Buffer.from('vibehub:user-api-key:v2'));
    d.setAuthTag(raw.subarray(raw.length - 16));
    d.update(raw.subarray(12, raw.length - 16));
    expect(() => d.final()).toThrow();
  });

  it('re-encrypts legacy ciphertexts and leaves v2 alone', () => {
    const upgraded = reencryptIfLegacy(LEGACY_VECTOR);
    expect(upgraded?.startsWith('v2:')).toBe(true);
    expect(decrypt(upgraded!)).toBe(PLAINTEXT);
    expect(reencryptIfLegacy(V2_VECTOR)).toBeNull();
  });

  it('fails closed in production when AUTH_SECRET is missing', () => {
    vi.stubEnv('AUTH_SECRET', '');
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => encrypt(PLAINTEXT)).toThrow('AUTH_SECRET is not set');
    expect(() => decrypt(V2_VECTOR)).toThrow('AUTH_SECRET is not set');
  });

  it('uses the dev fallback outside production', () => {
    vi.stubEnv('AUTH_SECRET', '');
    vi.stubEnv('NODE_ENV', 'development');
    expect(decrypt(encrypt(PLAINTEXT))).toBe(PLAINTEXT);
  });
});
