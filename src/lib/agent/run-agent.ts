import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { connectProjectSandbox } from "@/lib/sandbox/manager";
import { getAIProvider } from "@/lib/ai/provider";
import type { Msg } from "@/lib/ai/types";
import { redactSecrets } from "@/lib/security/validate";
import { runAgent, type RunStore, type RunResult, type StepPatch, type StepType } from "./engine";
import { resolveLimits, type AgentLimits } from "./limits";

const controllers = new Map<string, AbortController>();
const STALE_MS = 90_000;

export class ActiveRunError extends Error {}

/** Creates a queued run. The partial unique index guarantees one active run per project even under parallel requests. */
export async function createRun(input: { projectId: string; userId: string; prompt: string; provider?: string; limits?: Partial<AgentLimits>; parentRunId?: string }) {
  const providerName = input.provider || process.env.DEFAULT_AI_PROVIDER || "openai";
  getAIProvider(providerName); // fail fast with a clear message if the provider is not configured
  await failStaleRuns(input.projectId);
  const limits = resolveLimits(input.limits);
  try {
    return await prisma.agentRun.create({
      data: { projectId: input.projectId, userId: input.userId, prompt: input.prompt, provider: providerName, limits: limits as unknown as Prisma.InputJsonValue, parentRunId: input.parentRunId, status: "queued" }
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new ActiveRunError("Для этого проекта уже выполняется задача агента.");
    throw error;
  }
}

/** Runs whose worker disappeared (server restart/crash) are marked failed so the project is not blocked forever. */
export async function failStaleRuns(projectId?: string) {
  const cutoff = new Date(Date.now() - STALE_MS);
  await prisma.agentRun.updateMany({
    where: { status: { in: ["queued", "running"] }, ...(projectId ? { projectId } : {}), OR: [{ heartbeatAt: { lt: cutoff } }, { heartbeatAt: null, createdAt: { lt: cutoff } }] },
    data: { status: "failed", stopReason: "interrupted", error: "Выполнение прервано (перезапуск сервера). Можно повторить задачу.", finishedAt: new Date() }
  });
}

export function startRun(runId: string) {
  const controller = new AbortController();
  controllers.set(runId, controller);
  void executeRun(runId, controller).catch((e) => console.error("[agent-run]", runId, redactSecrets(String(e?.message ?? e)))).finally(() => controllers.delete(runId));
}

export async function requestCancel(runId: string) {
  await prisma.agentRun.updateMany({ where: { id: runId, status: { in: ["queued", "running"] } }, data: { cancelRequested: true } });
  controllers.get(runId)?.abort();
}

function dbStore(runId: string): RunStore & { seq: () => number } {
  let seq = 0;
  return {
    seq: () => seq,
    async addStep(step) {
      const row = await prisma.agentStep.create({ data: { runId, seq: ++seq, type: step.type as StepType, name: step.name, input: (step.input ?? undefined) as Prisma.InputJsonValue | undefined, output: step.output, ok: step.ok } });
      return row.id;
    },
    async updateStep(id, patch: StepPatch) {
      await prisma.agentStep.update({ where: { id }, data: { output: patch.output, ok: patch.ok, durationMs: patch.durationMs } });
    },
    async updateRun(patch) {
      await prisma.agentRun.update({ where: { id: runId }, data: { ...patch, plan: patch.plan as unknown as Prisma.InputJsonValue | undefined, heartbeatAt: new Date() } });
    },
    async isCancelRequested() {
      const r = await prisma.agentRun.findUnique({ where: { id: runId }, select: { cancelRequested: true } });
      return r?.cancelRequested === true;
    },
    async setPreviewPort(port) {
      const run = await prisma.agentRun.findUnique({ where: { id: runId }, select: { projectId: true } });
      if (run) await prisma.sandboxSession.updateMany({ where: { projectId: run.projectId }, data: { previewPort: port } });
    }
  };
}

async function executeRun(runId: string, controller: AbortController) {
  const run = await prisma.agentRun.findUnique({ where: { id: runId } });
  if (!run) return;
  const store = dbStore(runId);
  await prisma.agentRun.update({ where: { id: runId }, data: { status: "running", startedAt: new Date(), heartbeatAt: new Date() } });
  const heartbeat = setInterval(() => { void prisma.agentRun.update({ where: { id: runId }, data: { heartbeatAt: new Date() } }).catch(() => undefined); }, 15_000);

  let result: RunResult | null = null;
  let fatal: string | null = null;
  try {
    const sandbox = await connectProjectSandbox(run.projectId);
    const provider = getAIProvider(run.provider);
    const limits = resolveLimits((run.limits ?? {}) as Partial<AgentLimits>);
    const previous = await prisma.agentMessage.findMany({ where: { projectId: run.projectId }, orderBy: { createdAt: "desc" }, take: 12 });
    const history: Msg[] = previous.reverse().map((m) => (m.role === "assistant" ? { role: "assistant", content: m.content, toolCalls: [] } : { role: "user", content: m.content }));
    await prisma.agentMessage.create({ data: { projectId: run.projectId, role: "user", content: run.prompt, metadata: { runId } } });
    result = await runAgent({ provider, sandbox, store, limits, signal: controller.signal }, history, run.prompt);
  } catch (error) {
    fatal = redactSecrets(error instanceof Error ? error.message : String(error));
    console.error("[agent-run] fatal", runId, fatal);
  } finally {
    clearInterval(heartbeat);
  }

  const status = result ? (result.status === "succeeded" ? "succeeded" : result.status) : "failed";
  if (fatal) await store.addStep({ type: "error", name: "fatal", output: fatal, ok: false }).catch(() => undefined);
  await prisma.agentRun.update({
    where: { id: runId },
    data: { status, summary: result?.summary ?? null, stopReason: result?.stopReason ?? "fatal", error: fatal, finishedAt: new Date(), plan: (result?.plan ?? undefined) as unknown as Prisma.InputJsonValue | undefined }
  });
  const text = result?.summary ?? `Ошибка выполнения: ${fatal ?? "неизвестная"}`;
  await prisma.agentMessage.create({ data: { projectId: run.projectId, role: "assistant", content: text, metadata: { runId, status } } }).catch(() => undefined);
}
