import { NextResponse } from "next/server";
import { guardProject, clientIp, safeError } from "@/lib/api";
import { createProjectSandbox } from "@/lib/sandbox/manager";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";

const MAX_ACTIVE_SANDBOXES = Number(process.env.MAX_ACTIVE_SANDBOXES_PER_USER || 3);

export async function POST(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "sandbox:create", limit: 5, windowSec: 600 });
  if (g.response) return g.response;
  try {
    if (g.project.sandbox?.status === "running") {
      return NextResponse.json({ sandboxId: g.project.sandbox.externalId, status: "running" });
    }
    const active = await prisma.sandboxSession.count({ where: { status: "running", project: { userId: g.user.id } } });
    if (active >= MAX_ACTIVE_SANDBOXES) {
      return NextResponse.json({ error: `Лимит одновременных Sandbox: ${MAX_ACTIVE_SANDBOXES}.` }, { status: 403 });
    }
    const sandbox = await createProjectSandbox(projectId);
    await audit("sandbox.create", { userId: g.user.id, projectId, ip: clientIp(request) });
    return NextResponse.json({ sandboxId: sandbox.id, status: "running" }, { status: 201 });
  } catch (error) {
    return safeError(error, "Не удалось создать Sandbox");
  }
}
