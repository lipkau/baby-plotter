import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

const deriveKey = (sessionToken: string) =>
  Buffer.from(hkdfSync("sha256", sessionToken, "", "baby-plotter refresh token", 32));

/**
 * Encrypts a refresh token with a key derived from the session's cookie. The database has only a
 * hash of the cookie, so a copy of it isn't enough to decrypt the token.
 */
export function seal(sessionToken: string, refreshToken: string): Uint8Array {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(sessionToken), nonce, { authTagLength: TAG_BYTES });
  const text = Buffer.concat([cipher.update(refreshToken, "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), text]);
}

/** Throws when the cookie or the data is not the one from `seal`. */
export function open(sessionToken: string, sealed: Uint8Array): string {
  const nonce = sealed.subarray(0, NONCE_BYTES);
  const tag = sealed.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", deriveKey(sessionToken), nonce, { authTagLength: TAG_BYTES });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(sealed.subarray(NONCE_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
}
