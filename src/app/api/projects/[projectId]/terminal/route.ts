import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { guardProject, readJson, clientIp, safeError } from "@/lib/api";
import { sandboxFor } from "@/lib/studio";
import { audit } from "@/lib/audit";
import { redactSecrets } from "@/lib/security/validate";

type Ctx = { params: Promise<{ projectId: string }> };
const schema = z.object({ command: z.string().min(1).max(2000), timeoutSec: z.number().int().min(1).max(300).optional() });

/** Runs one command in the project sandbox (inside /home/user/project). Output has secrets redacted. */
export async function POST(request: NextRequest, context: Ctx) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "terminal", limit: 60, windowSec: 60 });
  if (g.response) return g.response;
  const body = await readJson(request, schema);
  if (body.response) return body.response;
  const s = await sandboxFor(g.project);
  if (s.response) return s.response;
  try {
    const started = Date.now();
    const r = await s.sandbox.run(body.data.command, (body.data.timeoutSec ?? 60) * 1000);
    await audit("terminal.exec", { userId: g.user.id, projectId, ip: clientIp(request), metadata: { command: redactSecrets(body.data.command).slice(0, 200), exitCode: r.exitCode } });
    return NextResponse.json({ stdout: redactSecrets(r.stdout), stderr: redactSecrets(r.stderr), exitCode: r.exitCode, durationMs: Date.now() - started });
  } catch (error) {
    return safeError(error, "Не удалось выполнить команду");
  }
}
