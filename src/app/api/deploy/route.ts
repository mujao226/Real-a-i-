import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { guardProject, readJson, clientIp } from "@/lib/api";
import { audit } from "@/lib/audit";

const schema = z.object({
  projectId: z.string().min(1).max(64),
  provider: z.enum(["external", "self-hosted"])
});

/**
 * Deployment adapter seam (Phase 5). Until a provider adapter exists this endpoint only records
 * the request and says so explicitly; it never reports a deployment as successful.
 */
export async function POST(request: NextRequest) {
  const peek = await request.clone().json().catch(() => null);
  const pid = typeof peek?.projectId === "string" ? peek.projectId : "";
  const g = await guardProject(request, pid, { bucket: "deploy", limit: 10, windowSec: 600 });
  if (g.response) return g.response;
  const body = await readJson(request, schema);
  if (body.response) return body.response;
  const deployment = await prisma.deployment.create({
    data: { projectId: g.project.id, provider: body.data.provider, status: "adapter_required" }
  });
  await audit("deploy.request", { userId: g.user.id, projectId: g.project.id, ip: clientIp(request), metadata: { provider: body.data.provider } });
  return NextResponse.json({
    deployment,
    message: "Запрос сохранён. Адаптер публикации ещё не подключён (Phase 5), приложение не опубликовано."
  }, { status: 202 });
}
