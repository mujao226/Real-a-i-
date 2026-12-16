import type { NextConfig } from "next";

const appSecurityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'" }
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  allowedDevOrigins: [process.env.RAILWAY_PUBLIC_DOMAIN].filter((d): d is string => Boolean(d)),
  experimental: { serverActions: { bodySizeLimit: "2mb" } },
  async headers() {
    // Preview responses set their own (sandboxing) CSP, so they are excluded here.
    return [{ source: "/((?!api/preview/).*)", headers: appSecurityHeaders }];
  }
};

export default nextConfig;
