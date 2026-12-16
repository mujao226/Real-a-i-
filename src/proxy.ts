import { NextResponse, type NextRequest } from "next/server";
import { allowedOrigins, isOriginAllowed } from "@/lib/security/origin";

/** CSRF / Origin validation for every state-changing API call. Auth.js has its own CSRF token; preview is token-authorised. */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/api/auth") || pathname.startsWith("/api/preview/")) return NextResponse.next();
  const ok = isOriginAllowed({
    method: request.method,
    origin: request.headers.get("origin"),
    secFetchSite: request.headers.get("sec-fetch-site"),
    host: request.headers.get("x-forwarded-host") || request.headers.get("host"),
    allowed: allowedOrigins()
  });
  if (!ok) return NextResponse.json({ error: "Недопустимый Origin запроса." }, { status: 403 });
  return NextResponse.next();
}

export const config = { matcher: ["/api/:path*"] };
