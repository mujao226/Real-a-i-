import { NextResponse } from "next/server";
import { guardProject } from "@/lib/api";
import { signPreviewToken } from "@/lib/security/preview-token";

/** Mints a short-lived URL for the sandboxed preview iframe. */
export async function POST(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "preview:token", limit: 60, windowSec: 60 });
  if (g.response) return g.response;
  if (g.project.sandbox?.status !== "running") return NextResponse.json({ error: "Sandbox не запущен." }, { status: 409 });
  const token = signPreviewToken(g.user.id, projectId, 3600);
  return NextResponse.json({ url: `/api/preview/${token}/`, expiresInSec: 3600 });
}
