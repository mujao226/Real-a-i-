import { NextResponse, type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { auth } from "../../auth";
import { ownedProject } from "@/lib/projects";
import { rateLimit } from "@/lib/security/rate-limit";
import { audit } from "@/lib/audit";
import { redactSecrets, ValidationError } from "@/lib/security/validate";

export function clientIp(request: Request) {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || null;
}

/** Logs the real error server-side (redacted) and returns a generic body with a reference id. */
export function safeError(error: unknown, fallback: string, status = 502) {
  const ref = randomUUID().slice(0, 8);
  const raw = error instanceof Error ? error.message : String(error);
  console.error(`[api-error ${ref}]`, redactSecrets(raw));
  if (error instanceof ValidationError) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ error: `${fallback} (ref ${ref})` }, { status });
}

export async function readJson<T extends z.ZodType>(request: Request, schema: T): Promise<{ data: z.infer<T>; response: null } | { data: null; response: NextResponse }> {
  let body: unknown;
  try { body = await request.json(); } catch { return { data: null, response: NextResponse.json({ error: "Некорректный JSON." }, { status: 400 }) }; }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return { data: null, response: NextResponse.json({ error: "Некорректные данные.", details: parsed.error.flatten() }, { status: 400 }) };
  return { data: parsed.data, response: null };
}

type GuardOpts = { bucket: string; limit: number; windowSec: number };

/** Auth + per-user rate limit. Every protected route goes through this. */
export async function guard(request: Request, opts: GuardOpts) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    await audit("auth.denied", { ip: clientIp(request), metadata: { path: new URL(request.url).pathname } });
    return { user: null, response: NextResponse.json({ error: "Требуется авторизация." }, { status: 401 }) };
  }
  const rl = await rateLimit(`u:${userId}:${opts.bucket}`, opts.limit, opts.windowSec);
  if (!rl.ok) {
    await audit("rate_limit.hit", { userId, ip: clientIp(request), metadata: { bucket: opts.bucket } });
    return { user: null, response: NextResponse.json({ error: "Слишком много запросов. Повторите позже." }, { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }) };
  }
  return { user: { id: userId }, response: null };
}

/** guard + ownership check. */
export async function guardProject(request: NextRequest | Request, projectId: string, opts: GuardOpts) {
  const g = await guard(request, opts);
  if (g.response) return { user: null, project: null, response: g.response };
  const project = await ownedProject(projectId, g.user!.id);
  if (!project) return { user: null, project: null, response: NextResponse.json({ error: "Проект не найден." }, { status: 404 }) };
  return { user: g.user!, project, response: null };
}
