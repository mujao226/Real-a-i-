import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { guardProject } from "@/lib/api";
import { requestCancel } from "@/lib/agent/run-agent";

type Ctx = { params: Promise<{ projectId: string; runId: string }> };

export async function GET(request: NextRequest, context: Ctx) {
  const { projectId, runId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "agent:read", limit: 120, windowSec: 60 });
  if (g.response) return g.response;
  const run = await prisma.agentRun.findFirst({ where: { id: runId, projectId }, include: { steps: { orderBy: { seq: "asc" } } } });
  if (!run) return NextResponse.json({ error: "Запуск не найден." }, { status: 404 });
  return NextResponse.json({ run });
}

/** Cancels a running task. */
export async function DELETE(request: NextRequest, context: Ctx) {
  const { projectId, runId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "agent:cancel", limit: 60, windowSec: 60 });
  if (g.response) return g.response;
  const run = await prisma.agentRun.findFirst({ where: { id: runId, projectId }, select: { id: true, status: true } });
  if (!run) return NextResponse.json({ error: "Запуск не найден." }, { status: 404 });
  if (!["queued", "running"].includes(run.status)) return NextResponse.json({ error: "Запуск уже завершён.", status: run.status }, { status: 409 });
  await requestCancel(runId);
  return NextResponse.json({ ok: true, status: "cancelling" }, { status: 202 });
}
