/** CSRF defence: state-changing requests must come from our own origin. */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function allowedOrigins(env: Record<string, string | undefined> = process.env): string[] {
  const list = [env.NEXTAUTH_URL, env.AUTH_URL, env.APP_ORIGIN, env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : undefined]
    .concat((env.EXTRA_ALLOWED_ORIGINS || "").split(","))
    .map((v) => v?.trim())
    .filter((v): v is string => Boolean(v));
  const origins = new Set<string>();
  for (const v of list) { try { origins.add(new URL(v).origin); } catch { /* ignore */ } }
  return [...origins];
}

export function isOriginAllowed(opts: { method: string; origin: string | null; secFetchSite: string | null; host: string | null; allowed: string[] }): boolean {
  if (SAFE_METHODS.has(opts.method.toUpperCase())) return true;
  if (opts.origin) {
    if (opts.allowed.includes(opts.origin)) return true;
    try { const u = new URL(opts.origin); if (opts.host && u.host === opts.host && u.protocol === "https:") return true; } catch { /* invalid */ }
    return false;
  }
  // No Origin header: accept only browsers that say it is same-origin; non-browser clients have no cookie session to abuse.
  return opts.secFetchSite === "same-origin" || opts.secFetchSite === null;
}
