import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { guardProject, clientIp, safeError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { ActiveRunError, createRun, startRun } from "@/lib/agent/run-agent";

type Ctx = { params: Promise<{ projectId: string; runId: string }> };

/** Recovery: re-runs a failed/cancelled/partial task. The new run sees the files already changed in the sandbox plus a note about the previous attempt. */
export async function POST(request: NextRequest, context: Ctx) {
  const { projectId, runId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "agent", limit: 20, windowSec: 600 });
  if (g.response) return g.response;
  const prev = await prisma.agentRun.findFirst({ where: { id: runId, projectId } });
  if (!prev) return NextResponse.json({ error: "Запуск не найден." }, { status: 404 });
  if (["queued", "running", "succeeded"].includes(prev.status)) return NextResponse.json({ error: "Повторять можно только неудачный, отменённый или частичный запуск." }, { status: 409 });
  if (g.project.sandbox?.status !== "running") return NextResponse.json({ error: "Sandbox не запущен." }, { status: 409 });
  const prompt = `${prev.prompt}\n\n[Повторная попытка. Предыдущий запуск завершился со статусом ${prev.status}${prev.stopReason ? ` (${prev.stopReason})` : ""}. Файлы в проекте уже содержат его изменения — сначала изучи текущее состояние, затем продолжи.${prev.summary ? `\nИтог прошлого запуска: ${prev.summary.slice(0, 1500)}` : ""}]`;
  try {
    const run = await createRun({ projectId, userId: g.user.id, prompt, provider: prev.provider, limits: (prev.limits ?? undefined) as never, parentRunId: prev.id });
    await audit("agent.run", { userId: g.user.id, projectId, ip: clientIp(request), metadata: { runId: run.id, retryOf: prev.id } });
    startRun(run.id);
    return NextResponse.json({ runId: run.id, status: run.status }, { status: 202 });
  } catch (error) {
    if (error instanceof ActiveRunError) return NextResponse.json({ error: error.message }, { status: 409 });
    return safeError(error, "Не удалось повторить запуск");
  }
}
