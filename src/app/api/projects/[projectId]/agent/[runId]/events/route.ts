import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { guardProject } from "@/lib/api";

export const maxDuration = 900;
const TERMINAL = new Set(["succeeded", "partial", "failed", "cancelled"]);

type Ctx = { params: Promise<{ projectId: string; runId: string }> };

/** Server-Sent Events: tails the run's steps from the database, so it survives reconnects and works across instances. */
export async function GET(request: NextRequest, context: Ctx) {
  const { projectId, runId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "agent:events", limit: 30, windowSec: 60 });
  if (g.response) return g.response;
  const exists = await prisma.agentRun.findFirst({ where: { id: runId, projectId }, select: { id: true } });
  if (!exists) return NextResponse.json({ error: "Запуск не найден." }, { status: 404 });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      let since = new Date(0);
      let closed = false;
      request.signal.addEventListener("abort", () => { closed = true; });
      const deadline = Date.now() + 15 * 60_000;
      try {
        while (!closed && Date.now() < deadline) {
          const run = await prisma.agentRun.findUnique({ where: { id: runId }, select: { status: true, plan: true, summary: true, stopReason: true, inputTokens: true, outputTokens: true, costUsd: true, rounds: true, toolCalls: true, model: true } });
          if (!run) break;
          const steps = await prisma.agentStep.findMany({ where: { runId, updatedAt: { gt: since } }, orderBy: { updatedAt: "asc" }, take: 200 });
          for (const s of steps) { send("step", s); if (s.updatedAt > since) since = s.updatedAt; }
          send("run", run);
          if (TERMINAL.has(run.status) && steps.length === 0) { send("done", { status: run.status }); break; }
          await new Promise((r) => setTimeout(r, 600));
        }
      } catch { /* client gone or db error: just end the stream */ }
      try { controller.close(); } catch { /* already closed */ }
    }
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" } });
}
