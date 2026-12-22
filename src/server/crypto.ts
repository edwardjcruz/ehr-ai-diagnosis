/** Encrypts tokens with AES-256-GCM before they reach the database. */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { encryptionSecrets } from './config';

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

// The secrets are long random values, so a plain hash is enough to get a key of the right size.
const keys = () => encryptionSecrets().map((secret) => createHash('sha256').update(secret).digest());

export function encrypt(text: string): string {
  if (!text) return '';
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', keys()[0]!, nonce, { authTagLength: TAG_BYTES });
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString('base64url');
}

export function decrypt(encrypted: string): string {
  if (!encrypted) return '';
  const data = Buffer.from(encrypted, 'base64url');
  const nonce = data.subarray(0, NONCE_BYTES);
  const tag = data.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES);
  const body = data.subarray(NONCE_BYTES + TAG_BYTES);
  for (const key of keys()) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
    } catch {
      // Another key may have encrypted it.
    }
  }
  throw new Error('No configured key can decrypt this token.');
}
