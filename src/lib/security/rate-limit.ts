import { prisma } from "@/lib/prisma";

export type RateLimitResult = { ok: boolean; remaining: number; retryAfterSec: number };

/**
 * Fixed-window limiter backed by Postgres. One atomic upsert per call, so parallel
 * requests (and multiple app instances) cannot bypass the counter.
 */
export async function rateLimit(key: string, limit: number, windowSec: number): Promise<RateLimitResult> {
  const rows = await prisma.$queryRaw<Array<{ count: number; window_start: Date }>>`
    INSERT INTO "RateLimit" ("key", "count", "windowStart")
    VALUES (${key}, 1, NOW())
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimit"."windowStart" < NOW() - (${windowSec} * INTERVAL '1 second') THEN 1 ELSE "RateLimit"."count" + 1 END,
      "windowStart" = CASE WHEN "RateLimit"."windowStart" < NOW() - (${windowSec} * INTERVAL '1 second') THEN NOW() ELSE "RateLimit"."windowStart" END
    RETURNING "count", "windowStart" AS window_start`;
  const row = rows[0];
  const elapsed = Math.floor((Date.now() - new Date(row.window_start).getTime()) / 1000);
  return { ok: row.count <= limit, remaining: Math.max(0, limit - row.count), retryAfterSec: Math.max(1, windowSec - elapsed) };
}
