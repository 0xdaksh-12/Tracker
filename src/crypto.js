import crypto from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const KEY_BYTES = 32;
const HKDF_INFO = Buffer.from('tracker-tasks-v1', 'utf8');

/**
 * Parse and validate a 64-character hex master encryption key.
 */
export function parseMasterKey(hexKey = process.env.ENCRYPTION_KEY) {
  if (!hexKey || !/^[0-9a-fA-F]{64}$/.test(hexKey.trim())) {
    throw new Error(
      'ENCRYPTION_KEY must be a 64-character hex string (32 bytes). Generate one with: openssl rand -hex 32'
    );
  }
  return Buffer.from(hexKey.trim(), 'hex');
}

/**
 * Derive a per-user 256-bit subkey via HKDF-SHA256 so ciphertext keys are isolated per user.
 */
export function deriveUserKey(masterKey, userId) {
  const derived = crypto.hkdfSync(
    'sha256',
    masterKey,
    Buffer.from(String(userId), 'utf8'),
    HKDF_INFO,
    KEY_BYTES
  );
  return Buffer.from(derived);
}

/**
 * Encrypt any JSON-serializable payload with AES-256-GCM and bind AAD to the userId.
 */
export function encryptJson(masterKey, userId, value) {
  const key = deriveUserKey(masterKey, userId);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(Buffer.from(String(userId), 'utf8'));

  const plaintext = Buffer.from(JSON.stringify(value), 'utf8');
  const enc = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  return { enc, iv, tag };
}

/**
 * Decrypt an AES-256-GCM encrypted JSON payload bound to userId.
 */
export function decryptJson(masterKey, userId, enc, iv, tag) {
  const key = deriveUserKey(masterKey, userId);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAAD(Buffer.from(String(userId), 'utf8'));
  decipher.setAuthTag(tag);

  const plaintext = Buffer.concat([decipher.update(enc), decipher.final()]);
  return JSON.parse(plaintext.toString('utf8'));
}

export function hashSessionToken(token) {
  return crypto.createHash('sha256').update(token, 'utf8').digest();
}

export function generateSessionToken() {
  return crypto.randomBytes(32).toString('base64url');
}
