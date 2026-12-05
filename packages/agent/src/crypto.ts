/**
 * Decrypts user API keys encrypted by the web backend (packages/web/src/lib/crypto.ts — keep in sync).
 *
 * v2:     "v2:" + base64url(iv[12] || ciphertext || tag[16]), AES-256-GCM, key = HKDF-SHA256(AUTH_SECRET)
 * legacy: "<iv hex>:<ciphertext hex>", AES-256-CBC, key = sha256(AUTH_SECRET) — still accepted for old jobs
 */
import crypto from 'node:crypto';

const DEV_SECRET = 'dev-secret-do-not-use-in-prod';

const V2_PREFIX = 'v2:';
const HKDF_SALT = 'vibehub/user-api-key-encryption';
const HKDF_INFO = 'aes-256-gcm/v2';
const AAD = Buffer.from('vibehub:user-api-key:v2');
const IV_LEN = 12;
const TAG_LEN = 16;

const LEGACY_RE = /^[0-9a-f]{32}:(?:[0-9a-f]{32})+$/i;

function getSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('AUTH_SECRET is not set; refusing to decrypt API keys');
  }
  return DEV_SECRET;
}

export function decryptApiKey(stored: string): string {
  const secret = getSecret();

  if (stored.startsWith(V2_PREFIX)) {
    const raw = Buffer.from(stored.slice(V2_PREFIX.length), 'base64url');
    if (raw.length < IV_LEN + TAG_LEN) throw new Error('Invalid ciphertext');
    const key = Buffer.from(crypto.hkdfSync('sha256', secret, HKDF_SALT, HKDF_INFO, 32));
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, IV_LEN), { authTagLength: TAG_LEN });
    decipher.setAAD(AAD);
    decipher.setAuthTag(raw.subarray(raw.length - TAG_LEN));
    return Buffer.concat([decipher.update(raw.subarray(IV_LEN, raw.length - TAG_LEN)), decipher.final()]).toString('utf8');
  }

  if (LEGACY_RE.test(stored)) {
    const [ivHex, ctHex] = stored.split(':');
    const key = crypto.createHash('sha256').update(secret).digest();
    const decipher = crypto.createDecipheriv('aes-256-cbc', key, Buffer.from(ivHex, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(ctHex, 'hex')), decipher.final()]).toString('utf8');
  }

  throw new Error('Unrecognized ciphertext format');
}
