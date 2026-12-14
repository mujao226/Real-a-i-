import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { decryptSecret } from "@/lib/crypto";
import { E2BSandboxAdapter } from "@/lib/sandbox/e2b-adapter";
import { verifyPreviewToken } from "@/lib/security/preview-token";
import { rateLimit } from "@/lib/security/rate-limit";
import { isAllowedPreviewHost } from "@/lib/security/validate";
import { safeError } from "@/lib/api";

const MAX_BODY = 5_000_000;
const MAX_HTML = 5_000_000;

/** Documents served through the proxy run in an opaque origin: no cookies, storage or access to the app's DOM/APIs. */
const PREVIEW_CSP = "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads";

function deny(status: number, message: string) {
  return NextResponse.json({ error: message }, { status, headers: { "Content-Security-Policy": PREVIEW_CSP, "Cache-Control": "no-store" } });
}

async function proxy(request: NextRequest, context: { params: Promise<{ token: string; path?: string[] }> }) {
  const { token, path = [] } = await context.params;
  const grant = verifyPreviewToken(token);
  if (!grant) return deny(401, "Ссылка предпросмотра недействительна или истекла.");

  const rl = await rateLimit(`u:${grant.userId}:preview`, 900, 60);
  if (!rl.ok) return deny(429, "Слишком много запросов.");

  const record = await prisma.sandboxSession.findFirst({
    where: { projectId: grant.projectId, project: { userId: grant.userId }, status: "running" }
  });
  if (!record || record.provider !== "e2b") return deny(404, "Preview недоступен.");

  try {
    const sandbox = await E2BSandboxAdapter.connect(record.externalId);
    const base = new URL(sandbox.getPreviewUrl(record.previewPort));
    if (base.protocol !== "https:" || !isAllowedPreviewHost(base.hostname)) throw new Error("Preview host is not allowed");
    const target = new URL(`${base.origin}/${path.map(encodeURIComponent).join("/")}`);
    if (target.origin !== base.origin) throw new Error("Preview target mismatch");
    target.search = request.nextUrl.search;

    const headers = new Headers();
    const trafficToken = record.trafficTokenEncrypted ? decryptSecret(record.trafficTokenEncrypted) : sandbox.trafficToken;
    if (trafficToken) headers.set("e2b-traffic-access-token", trafficToken);
    const contentType = request.headers.get("content-type");
    if (contentType) headers.set("content-type", contentType);
    // Cookies, Authorization and Origin of the visitor are never forwarded upstream.

    let body: ArrayBuffer | undefined;
    if (!["GET", "HEAD"].includes(request.method)) {
      body = await request.arrayBuffer();
      if (body.byteLength > MAX_BODY) return deny(413, "Тело запроса слишком большое.");
    }
    const upstream = await fetch(target, { method: request.method, headers, body, redirect: "manual", signal: AbortSignal.timeout(20_000) });

    const out = new Headers();
    const upstreamType = upstream.headers.get("content-type") || "application/octet-stream";
    out.set("content-type", upstreamType);
    out.set("cache-control", "no-store");
    out.set("content-security-policy", PREVIEW_CSP);
    out.set("x-content-type-options", "nosniff");
    out.set("referrer-policy", "no-referrer");
    // Set-Cookie and every other upstream header are dropped on purpose.

    const prefix = `/api/preview/${token}`;
    if (upstream.status >= 300 && upstream.status < 400) {
      const location = upstream.headers.get("location");
      if (location) {
        try {
          const resolved = new URL(location, base.origin);
          // Only same-upstream redirects are followed through the proxy; others are dropped (no open redirect).
          if (resolved.origin === base.origin) out.set("location", `${prefix}${resolved.pathname}${resolved.search}`);
        } catch { /* ignore malformed location */ }
      }
      return new NextResponse(null, { status: upstream.status, headers: out });
    }
    if (upstreamType.includes("text/html")) {
      const raw = await upstream.text();
      if (raw.length > MAX_HTML) return deny(502, "Ответ слишком большой.");
      const html = raw.replaceAll('="/', `="${prefix}/`).replaceAll("='/", `='${prefix}/`);
      return new NextResponse(html, { status: upstream.status, headers: out });
    }
    return new NextResponse(upstream.body, { status: upstream.status, headers: out });
  } catch (error) {
    return safeError(error, "Ошибка proxy предпросмотра");
  }
}
export const GET = proxy;
export const HEAD = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
