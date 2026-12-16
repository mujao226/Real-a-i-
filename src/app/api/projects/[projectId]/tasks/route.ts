import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { guardProject, readJson, clientIp, safeError } from "@/lib/api";
import { sandboxFor } from "@/lib/studio";
import { audit } from "@/lib/audit";
import { redactSecrets } from "@/lib/security/validate";
import { extractDiagnostics } from "@/lib/agent/diagnostics";

type Ctx = { params: Promise<{ projectId: string }> };
const COMMANDS = { install: "npm install --no-audit --no-fund", build: "npm run build", test: "npm test" } as const;
const schema = z.object({ task: z.enum(["install", "build", "test"]) });

/** Build logs: runs install / build / test and returns the output with parsed errors (file, line, code). */
export async function POST(request: NextRequest, context: Ctx) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "tasks", limit: 20, windowSec: 60 });
  if (g.response) return g.response;
  const body = await readJson(request, schema);
  if (body.response) return body.response;
  const s = await sandboxFor(g.project);
  if (s.response) return s.response;
  try {
    const started = Date.now();
    const r = await s.sandbox.run(COMMANDS[body.data.task], 300_000);
    const output = redactSecrets(`${r.stdout}${r.stderr ? `\n${r.stderr}` : ""}`);
    await audit("task.run", { userId: g.user.id, projectId, ip: clientIp(request), metadata: { task: body.data.task, exitCode: r.exitCode } });
    return NextResponse.json({ task: body.data.task, ok: r.exitCode === 0, exitCode: r.exitCode, output, diagnostics: r.exitCode === 0 ? [] : extractDiagnostics(output), durationMs: Date.now() - started });
  } catch (error) {
    return safeError(error, "Не удалось выполнить задачу");
  }
}
