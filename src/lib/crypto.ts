import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function key() {
  const raw = process.env.ENCRYPTION_KEY;
  if (!raw || !/^[a-f0-9]{64}$/i.test(raw)) {
    throw new Error("ENCRYPTION_KEY должен содержать 64 hex-символа (32 байта).");
  }
  return Buffer.from(raw, "hex");
}

export function encryptSecret(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, encrypted].map((b) => b.toString("base64url")).join(".");
}

export function decryptSecret(value: string) {
  const [iv, tag, encrypted] = value.split(".").map((v) => Buffer.from(v, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

const TOKEN_PREFIX = "enc:v1:";
export function isEncryptedToken(value: string) { return value.startsWith(TOKEN_PREFIX); }
/** Encrypts OAuth tokens before they are written to the database. Idempotent. */
export function encryptToken(value: string | null | undefined) {
  if (!value) return value ?? null;
  return isEncryptedToken(value) ? value : TOKEN_PREFIX + encryptSecret(value);
}
/** Decrypts; legacy plaintext values (written before encryption was enabled) pass through. */
export function decryptToken(value: string | null | undefined) {
  if (!value) return null;
  return isEncryptedToken(value) ? decryptSecret(value.slice(TOKEN_PREFIX.length)) : value;
}
