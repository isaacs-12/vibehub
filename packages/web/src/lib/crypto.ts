/**
 * Symmetric encryption for user API keys at rest.
 *
 * Current format (v2):  "v2:" + base64url(iv[12] || ciphertext || tag[16])
 *   AES-256-GCM. Key = HKDF-SHA256(AUTH_SECRET, salt/info below), so it is
 *   independent of the HS256 JWT key and NextAuth key that also use AUTH_SECRET.
 *
 * Legacy format (v1):   "<iv hex>:<ciphertext hex>"
 *   AES-256-CBC, key = sha256(AUTH_SECRET), no authentication. Decrypt-only;
 *   rows are re-encrypted to v2 on read (see resolve-compile-model.ts).
 *
 * The compile agent decrypts these keys too: keep packages/agent/src/crypto.ts in sync.
 */
import crypto from 'crypto';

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
    throw new Error('AUTH_SECRET is not set; refusing to encrypt or decrypt API keys');
  }
  return DEV_SECRET;
}

function v2Key(secret: string): Buffer {
  return Buffer.from(crypto.hkdfSync('sha256', secret, HKDF_SALT, HKDF_INFO, 32));
}

function legacyKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(secret).digest();
}

export function encrypt(text: string): string {
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', v2Key(getSecret()), iv, { authTagLength: TAG_LEN });
  cipher.setAAD(AAD);
  const ct = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return V2_PREFIX + Buffer.concat([iv, ct, cipher.getAuthTag()]).toString('base64url');
}

export function decrypt(stored: string): string {
  const secret = getSecret();

  if (stored.startsWith(V2_PREFIX)) {
    const raw = Buffer.from(stored.slice(V2_PREFIX.length), 'base64url');
    if (raw.length < IV_LEN + TAG_LEN) throw new Error('Invalid ciphertext');
    const iv = raw.subarray(0, IV_LEN);
    const tag = raw.subarray(raw.length - TAG_LEN);
    const ct = raw.subarray(IV_LEN, raw.length - TAG_LEN);
    const decipher = crypto.createDecipheriv('aes-256-gcm', v2Key(secret), iv, { authTagLength: TAG_LEN });
    decipher.setAAD(AAD);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  }

  if (isLegacy(stored)) {
    const [ivHex, ctHex] = stored.split(':');
    const decipher = crypto.createDecipheriv('aes-256-cbc', legacyKey(secret), Buffer.from(ivHex, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(ctHex, 'hex')), decipher.final()]).toString('utf8');
  }

  throw new Error('Unrecognized ciphertext format');
}

/** True for the unauthenticated AES-256-CBC format written before v2. */
export function isLegacy(stored: string): boolean {
  return LEGACY_RE.test(stored);
}

/** Returns a v2 re-encryption of a legacy ciphertext, or null if it is already current. */
export function reencryptIfLegacy(stored: string): string | null {
  return isLegacy(stored) ? encrypt(decrypt(stored)) : null;
}
