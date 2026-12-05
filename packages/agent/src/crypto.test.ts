import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { decryptApiKey } from './crypto.ts';

const SECRET = 'test-secret-for-vectors';
const PLAINTEXT = 'sk-ant-test-0123456789';

// Fixed vectors, shared with packages/web/src/lib/crypto.test.ts so both packages agree on the format.
const LEGACY_VECTOR = '00112233445566778899aabbccddeeff:7b120d9127af946b7f7e72d787b12f397dd29a4fa8332d4a3e765ba36ea3128b';
const V2_VECTOR = 'v2:AQIDBAUGBwgJCgsM6wIpOFAs1uzZ6rZZ4F2_RkxmDSvmvcobRLqw0of_qJaA-GbWAxk';

describe('decryptApiKey', () => {
  const saved = { AUTH_SECRET: process.env.AUTH_SECRET, NODE_ENV: process.env.NODE_ENV };

  beforeEach(() => {
    process.env.AUTH_SECRET = SECRET;
  });
  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('decrypts the v2 (AES-256-GCM) vector written by the web backend', () => {
    assert.equal(decryptApiKey(V2_VECTOR), PLAINTEXT);
  });

  it('decrypts the legacy AES-256-CBC vector', () => {
    assert.equal(decryptApiKey(LEGACY_VECTOR), PLAINTEXT);
  });

  it('rejects a tampered v2 ciphertext', () => {
    const raw = Buffer.from(V2_VECTOR.slice(3), 'base64url');
    raw[14] ^= 0x01;
    assert.throws(() => decryptApiKey('v2:' + raw.toString('base64url')));
  });

  it('rejects the wrong secret', () => {
    process.env.AUTH_SECRET = 'other-secret';
    assert.throws(() => decryptApiKey(V2_VECTOR));
  });

  it('rejects unknown formats', () => {
    assert.throws(() => decryptApiKey('garbage'), /Unrecognized ciphertext format/);
  });

  it('fails closed in production when AUTH_SECRET is missing', () => {
    delete process.env.AUTH_SECRET;
    process.env.NODE_ENV = 'production';
    assert.throws(() => decryptApiKey(V2_VECTOR), /AUTH_SECRET is not set/);
  });
});
