import { describe, expect, it } from "vitest";
import { encryptToken, decryptToken, encryptSecret, decryptSecret, isEncryptedToken } from "@/lib/crypto";
import { signPreviewToken, verifyPreviewToken } from "@/lib/security/preview-token";

describe("token encryption", () => {
  it("round-trips and does not leak plaintext", () => {
    const enc = encryptToken("gho_supersecrettoken1234567890")!;
    expect(isEncryptedToken(enc)).toBe(true);
    expect(enc).not.toContain("supersecret");
    expect(decryptToken(enc)).toBe("gho_supersecrettoken1234567890");
  });
  it("is idempotent and tolerates legacy plaintext", () => {
    const enc = encryptToken("abc")!;
    expect(encryptToken(enc)).toBe(enc);
    expect(decryptToken("legacy-plain")).toBe("legacy-plain");
    expect(decryptToken(null)).toBeNull();
  });
  it("uses random IV and detects tampering", () => {
    expect(encryptSecret("x")).not.toBe(encryptSecret("x"));
    const enc = encryptSecret("value");
    const [iv, tag, data] = enc.split(".");
    const flipped = [iv, tag, Buffer.from(Buffer.from(data, "base64url").map((b) => b ^ 1)).toString("base64url")].join(".");
    expect(() => decryptSecret(flipped)).toThrow();
  });
});

describe("preview token", () => {
  it("verifies a valid token", () => expect(verifyPreviewToken(signPreviewToken("u1", "p1"))).toEqual({ userId: "u1", projectId: "p1" }));
  it("rejects expired", () => expect(verifyPreviewToken(signPreviewToken("u1", "p1", 10, Date.now() - 60_000))).toBeNull());
  it("rejects tampered payload and signature", () => {
    const [payload, sig] = signPreviewToken("u1", "p1").split(".");
    const forged = Buffer.from(JSON.stringify({ u: "u2", p: "p1", e: 9999999999 })).toString("base64url");
    expect(verifyPreviewToken(`${forged}.${sig}`)).toBeNull();
    expect(verifyPreviewToken(`${payload}.AAAA`)).toBeNull();
    expect(verifyPreviewToken("garbage")).toBeNull();
    expect(verifyPreviewToken("")).toBeNull();
  });
});
