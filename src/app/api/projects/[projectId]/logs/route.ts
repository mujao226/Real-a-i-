import { NextRequest, NextResponse } from "next/server";
import { guardProject, safeError } from "@/lib/api";
import { sandboxFor } from "@/lib/studio";
import { DEV_LOG } from "@/lib/agent/execute-tool";
import { redactSecrets } from "@/lib/security/validate";
import { extractDiagnostics } from "@/lib/agent/diagnostics";

type Ctx = { params: Promise<{ projectId: string }> };

/** Console output of the dev server (tail) plus diagnostics parsed from it. */
export async function GET(request: NextRequest, context: Ctx) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "logs", limit: 240, windowSec: 60 });
  if (g.response) return g.response;
  const s = await sandboxFor(g.project);
  if (s.response) return s.response;
  try {
    const lines = Math.min(Math.max(Number(request.nextUrl.searchParams.get("lines")) || 200, 10), 1000);
    const r = await s.sandbox.run(`tail -n ${lines} ${DEV_LOG} 2>/dev/null`);
    const text = redactSecrets(r.stdout);
    return NextResponse.json({ log: text, diagnostics: extractDiagnostics(text) });
  } catch (error) {
    return safeError(error, "Не удалось прочитать логи");
  }
}
