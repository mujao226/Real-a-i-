import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { guardProject, readJson, clientIp, safeError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { ActiveRunError, createRun, startRun } from "@/lib/agent/run-agent";

const schema = z.object({
  prompt: z.string().trim().min(1).max(12000),
  provider: z.enum(["openai", "anthropic"]).optional(),
  limits: z.object({
    maxRounds: z.number().int().positive().optional(),
    maxToolCalls: z.number().int().positive().optional(),
    maxDurationMs: z.number().int().positive().optional(),
    maxTotalTokens: z.number().int().positive().optional(),
    maxCostUsd: z.number().positive().optional(),
    maxFixAttempts: z.number().int().positive().optional(),
    maxVerifyLoops: z.number().int().positive().optional()
  }).optional()
});

type Ctx = { params: Promise<{ projectId: string }> };

/** Starts an agent run in the background and returns immediately; follow it via /agent/:runId/events. */
export async function POST(request: NextRequest, context: Ctx) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "agent", limit: 20, windowSec: 600 });
  if (g.response) return g.response;
  if (!g.project.sandbox || g.project.sandbox.status !== "running") {
    return NextResponse.json({ error: "Сначала создайте Sandbox: POST /api/projects/:id/sandbox." }, { status: 409 });
  }
  const body = await readJson(request, schema);
  if (body.response) return body.response;
  try {
    const run = await createRun({ projectId, userId: g.user.id, prompt: body.data.prompt, provider: body.data.provider, limits: body.data.limits });
    await audit("agent.run", { userId: g.user.id, projectId, ip: clientIp(request), metadata: { runId: run.id, provider: run.provider, promptChars: body.data.prompt.length } });
    startRun(run.id);
    return NextResponse.json({ runId: run.id, status: run.status }, { status: 202 });
  } catch (error) {
    if (error instanceof ActiveRunError) return NextResponse.json({ error: error.message }, { status: 409 });
    if (error instanceof Error && /не настроен/.test(error.message)) return NextResponse.json({ error: error.message }, { status: 503 });
    return safeError(error, "Не удалось запустить агента");
  }
}

export async function GET(request: NextRequest, context: Ctx) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "agent:read", limit: 120, windowSec: 60 });
  if (g.response) return g.response;
  const runs = await prisma.agentRun.findMany({
    where: { projectId }, orderBy: { createdAt: "desc" }, take: 30,
    select: { id: true, status: true, prompt: true, provider: true, model: true, summary: true, stopReason: true, inputTokens: true, outputTokens: true, costUsd: true, rounds: true, toolCalls: true, createdAt: true, startedAt: true, finishedAt: true }
  });
  return NextResponse.json({ runs });
}
