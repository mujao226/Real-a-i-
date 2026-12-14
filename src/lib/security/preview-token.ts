import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Preview documents run in an opaque origin (CSP sandbox), so they never carry the session cookie.
 * Access is granted by a short-lived HMAC-signed token placed in the URL path instead.
 */
function secret() {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 16) throw new Error("AUTH_SECRET не настроен.");
  return `preview:${s}`;
}

export function signPreviewToken(userId: string, projectId: string, ttlSec = 3600, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ u: userId, p: projectId, e: Math.floor(now / 1000) + ttlSec })).toString("base64url");
  const sig = createHmac("sha256", secret()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyPreviewToken(token: string, now = Date.now()): { userId: string; projectId: string } | null {
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = createHmac("sha256", secret()).update(payload).digest();
  let given: Buffer;
  try { given = Buffer.from(sig, "base64url"); } catch { return null; }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { u?: string; p?: string; e?: number };
    if (!data.u || !data.p || typeof data.e !== "number" || data.e * 1000 < now) return null;
    return { userId: data.u, projectId: data.p };
  } catch { return null; }
}
