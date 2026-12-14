import { describe, expect, it } from "vitest";
import { allowedOrigins, isOriginAllowed } from "@/lib/security/origin";

const allowed = ["https://app.example.com"];
const base = { host: "app.example.com", secFetchSite: null, allowed };
describe("CSRF origin check", () => {
  it("lets safe methods through", () => expect(isOriginAllowed({ ...base, method: "GET", origin: "https://evil.com" })).toBe(true));
  it("allows same origin POST", () => expect(isOriginAllowed({ ...base, method: "POST", origin: "https://app.example.com" })).toBe(true));
  it("blocks cross-site POST", () => expect(isOriginAllowed({ ...base, method: "POST", origin: "https://evil.com" })).toBe(false));
  it("blocks null origin (sandboxed iframes)", () => expect(isOriginAllowed({ ...base, method: "POST", origin: "null" })).toBe(false));
  it("blocks cross-site fetch without Origin", () => expect(isOriginAllowed({ ...base, method: "DELETE", origin: null, secFetchSite: "cross-site" })).toBe(false));
  it("allows non-browser client without Origin", () => expect(isOriginAllowed({ ...base, method: "POST", origin: null })).toBe(true));
  it("builds origins from env", () => expect(allowedOrigins({ NEXTAUTH_URL: "https://a.com/x", RAILWAY_PUBLIC_DOMAIN: "b.up.railway.app" })).toEqual(["https://a.com", "https://b.up.railway.app"]));
});
