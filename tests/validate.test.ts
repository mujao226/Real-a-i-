import { describe, expect, it } from "vitest";
import { safeRelativePath, safeDirectory, validBranch, parseGitHubRepoUrl, validEnvName, shellQuote, validateCommand, isAllowedPreviewHost, redactSecrets, ValidationError } from "@/lib/security/validate";

describe("path traversal", () => {
  it("normalizes safe paths", () => {
    expect(safeRelativePath("src//app/./page.tsx")).toBe("src/app/page.tsx");
    expect(safeRelativePath("/etc/passwd")).toBe("etc/passwd"); // absolute is re-rooted inside project
  });
  it.each(["../x", "a/../../b", "a/..", "..", "", ".", "a\\..\\b", "a\u0000b", ".git/config", ".git/hooks/pre-commit", "a\nb"])("rejects %j", (p) => {
    expect(() => safeRelativePath(p)).toThrow(ValidationError);
  });
  it("rejects oversized path", () => { expect(() => safeRelativePath("a/".repeat(200))).toThrow(); });
  it("directory root", () => { expect(safeDirectory("")).toBe("."); expect(safeDirectory(".")).toBe("."); expect(() => safeDirectory("../")).toThrow(); });
});

describe("git refs", () => {
  it("accepts normal branches", () => { expect(validBranch("main")).toBe(true); expect(validBranch("forgeai/ab12cd34")).toBe(true); });
  it.each(["", "-x", "a..b", "a//b", "/a", "a/", "a b", "a;rm", "x.lock", "a@{b}", "a$(id)"])("rejects %j", (b) => expect(validBranch(b)).toBe(false));
});

describe("github url (SSRF)", () => {
  it("parses valid", () => { expect(parseGitHubRepoUrl("https://github.com/o/r.git")).toEqual({ owner: "o", repo: "r" }); });
  it.each(["http://github.com/o/r", "https://evil.com/o/r", "https://github.com.evil.com/o/r", "https://u:p@github.com/o/r", "https://github.com:444/o/r", "https://github.com/o", "https://github.com/o/..", "file:///etc/passwd", "nonsense"])("rejects %s", (u) => {
    expect(() => parseGitHubRepoUrl(u)).toThrow(ValidationError);
  });
});

describe("env names and shell", () => {
  it("validates env names", () => { expect(validEnvName("API_KEY")).toBe(true); for (const n of ["api", "1A", "A-B", "PATH", "LD_PRELOAD", "NODE_OPTIONS", "A=B", "", "A".repeat(65)]) expect(validEnvName(n)).toBe(false); });
  it("quotes shell metacharacters", () => { expect(shellQuote("a'b; rm -rf /")).toBe(`'a'\\''b; rm -rf /'`); });
  it("limits commands", () => { expect(() => validateCommand("")).toThrow(); expect(() => validateCommand("x".repeat(2001))).toThrow(); expect(() => validateCommand("a\u0000b")).toThrow(); expect(validateCommand("npm test")).toBe("npm test"); });
});

describe("preview upstream host (SSRF)", () => {
  it("allows e2b subdomains only", () => {
    expect(isAllowedPreviewHost("3000-abc.e2b.app")).toBe(true);
    for (const h of ["e2b.app", "evil.com", "e2b.app.evil.com", "localhost", "169.254.169.254", "127.0.0.1", "xe2b.app"]) expect(isAllowedPreviewHost(h)).toBe(false);
  });
});

describe("redaction", () => {
  it("hides secrets", () => {
    const out = redactSecrets('key e2b_0123456789abcdef0123456789abcdef01234567 and cd-FAKEKEYFAKEKEYFAKEKEYFAKEKEYFAKEKEYFAKE; password=hunter2222');
    expect(out).not.toMatch(/e2b_0123|FAKEKEY|hunter2222/);
  });
});
