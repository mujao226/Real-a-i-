import type { SandboxAdapter } from "@/lib/sandbox/types";
import { safeDirectory, safeRelativePath, shellQuote, validateCommand } from "@/lib/security/validate";
import { extractDiagnostics, truncateOutput } from "./diagnostics";
import type { AgentLimits } from "./limits";

export type PlanTask = { id: string; title: string; status: "pending" | "in_progress" | "done" | "blocked" };
export type ToolState = {
  editedFiles: Set<string>;
  failCounts: Map<string, number>;
  plan: PlanTask[];
  previewPort: number | null;
  finish: { status: "success" | "partial" | "failed"; summary: string } | null;
};
export type ToolContext = {
  sandbox: SandboxAdapter;
  limits: AgentLimits;
  state: ToolState;
  onPlan?: (plan: PlanTask[]) => void | Promise<void>;
  onPreviewPort?: (port: number) => void | Promise<void>;
  sleep?: (ms: number) => Promise<void>;
};

export const DEV_LOG = ".forgeai-dev.log";
const PROTECTED = new Set(["package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "tsconfig.json", "next.config.js", "next.config.ts", "next.config.mjs", "vite.config.ts", "vite.config.js"]);
const GREP_EXCLUDES = "--exclude-dir=node_modules --exclude-dir=.git --exclude-dir=.next --exclude-dir=dist --exclude-dir=build --exclude=*.lock --exclude=package-lock.json --exclude=.forgeai-dev.log";

export function newToolState(): ToolState {
  return { editedFiles: new Set(), failCounts: new Map(), plan: [], previewPort: null, finish: null };
}

function str(v: unknown, field: string, { allowEmpty = false } = {}) {
  if (typeof v !== "string" || (!allowEmpty && !v.trim())) throw new Error(`Поле ${field} обязательно.`);
  return v;
}
function optInt(v: unknown, min: number, max: number, def: number) {
  const n = typeof v === "number" ? Math.floor(v) : def;
  return Math.min(Math.max(Number.isFinite(n) ? n : def, min), max);
}

export async function executeAgentTool(ctx: ToolContext, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { sandbox, limits, state } = ctx;
  switch (name) {
    case "update_plan": {
      const tasks = Array.isArray(args.tasks) ? args.tasks : [];
      if (!tasks.length || tasks.length > 30) throw new Error("tasks: от 1 до 30 подзадач.");
      const plan = tasks.map((t, i) => {
        const o = (t ?? {}) as Record<string, unknown>;
        const status = ["pending", "in_progress", "done", "blocked"].includes(String(o.status)) ? (o.status as PlanTask["status"]) : "pending";
        return { id: String(o.id ?? i + 1).slice(0, 40), title: String(o.title ?? "").slice(0, 200), status };
      });
      state.plan = plan;
      await ctx.onPlan?.(plan);
      return { ok: true, tasks: plan.length, done: plan.filter((t) => t.status === "done").length };
    }
    case "list_files": {
      const dir = safeDirectory(typeof args.path === "string" ? args.path : ".");
      const max = optInt(args.max, 1, 1000, 300);
      const files = await sandbox.listFiles(dir);
      return { total: files.length, shown: Math.min(files.length, max), files: files.slice(0, max), truncated: files.length > max };
    }
    case "read_file": {
      const path = safeRelativePath(str(args.path, "path"));
      const content = await sandbox.readFile(path);
      const lines = content.split("\n");
      const start = optInt(args.start_line, 1, Math.max(lines.length, 1), 1);
      const end = optInt(args.end_line, start, Math.max(lines.length, 1), lines.length);
      const slice = lines.slice(start - 1, end).join("\n");
      const out = truncateOutput(slice, limits.maxToolOutputChars * 2);
      return { path, total_lines: lines.length, start_line: start, end_line: Math.min(end, lines.length), content: out, truncated: out.length < slice.length };
    }
    case "search_code": {
      const query = str(args.query, "query");
      if (query.length > 300) throw new Error("query слишком длинный.");
      const dir = safeDirectory(typeof args.path === "string" ? args.path : ".");
      const max = optInt(args.max, 1, 300, 100);
      const r = await sandbox.run(`grep -rnIF ${GREP_EXCLUDES} -m 20 -e ${shellQuote(query)} -- ${shellQuote(dir)} | head -n ${max}`, 30_000);
      const matches = r.stdout.split("\n").filter(Boolean);
      return { matches: matches.map((l) => (l.length > 300 ? `${l.slice(0, 300)}…` : l)), count: matches.length };
    }
    case "write_file": {
      const path = safeRelativePath(str(args.path, "path"));
      const content = str(args.content, "content", { allowEmpty: true });
      await sandbox.writeFile(path, content);
      state.editedFiles.add(path);
      return { ok: true, path, bytes: Buffer.byteLength(content) };
    }
    case "edit_file": {
      const path = safeRelativePath(str(args.path, "path"));
      const oldS = str(args.old_string, "old_string");
      const newS = str(args.new_string, "new_string", { allowEmpty: true });
      const original = await sandbox.readFile(path);
      const count = original.split(oldS).length - 1;
      if (count === 0) throw new Error("old_string не найден в файле. Прочитай файл заново и укажи точный фрагмент.");
      if (count > 1 && args.replace_all !== true) throw new Error(`old_string встречается ${count} раз. Добавь контекст или replace_all=true.`);
      await sandbox.writeFile(path, original.split(oldS).join(newS));
      state.editedFiles.add(path);
      return { ok: true, path, replacements: count };
    }
    case "delete_file": {
      const path = safeRelativePath(str(args.path, "path"));
      const force = args.force === true;
      await sandbox.readFile(path); // throws if missing
      const base = path.split("/").pop()!;
      if (PROTECTED.has(base) && !force) return { deleted: false, reason: `${base} — критичный файл проекта.`, hint: "Повтори с force=true, если это действительно нужно." };
      const stem = base.replace(/\.[^.]+$/, "");
      let referencedBy: string[] = [];
      if (stem.length >= 2) {
        const r = await sandbox.run(`grep -rlIF ${GREP_EXCLUDES} -e ${shellQuote(stem)} -- . | head -n 20`, 30_000);
        referencedBy = r.stdout.split("\n").map((l) => l.replace(/^\.\//, "")).filter((l) => l && l !== path);
      }
      if (referencedBy.length && !force) return { deleted: false, reason: "На файл (или его имя) ссылаются другие файлы.", referencedBy, hint: "Обнови ссылки и повтори, либо force=true." };
      await sandbox.deleteFile(path);
      state.editedFiles.add(path);
      return { deleted: true, path, referencedBy };
    }
    case "run_command": {
      const command = validateCommand(str(args.command, "command"));
      const key = command.replace(/\s+/g, " ").trim().slice(0, 200);
      const failures = state.failCounts.get(key) ?? 0;
      if (failures >= limits.maxFixAttempts) {
        return { exitCode: null, budget_exhausted: true, message: `Лимит попыток (${limits.maxFixAttempts}) для этой команды исчерпан. Остановись, не повторяй её: заверши задачу через finish_task со статусом partial/failed и опиши ошибку.` };
      }
      const timeoutMs = optInt(args.timeout_seconds, 1, 600, 90) * 1000;
      const r = await sandbox.run(command, timeoutMs);
      const merged = `${r.stdout}\n${r.stderr}`;
      const result: Record<string, unknown> = {
        exitCode: r.exitCode,
        stdout: truncateOutput(r.stdout, limits.maxToolOutputChars),
        stderr: truncateOutput(r.stderr, limits.maxToolOutputChars / 2)
      };
      if (r.exitCode !== 0) {
        state.failCounts.set(key, failures + 1);
        result.diagnostics = extractDiagnostics(merged);
        result.attempts_left = Math.max(0, limits.maxFixAttempts - failures - 1);
      } else state.failCounts.delete(key);
      return result;
    }
    case "start_preview": {
      const command = validateCommand(typeof args.command === "string" && args.command.trim() ? args.command : "npm run dev");
      const port = optInt(args.port, 1024, 65535, 3000);
      await sandbox.run(`pkill -f "[.]forgeai-dev[.]log" >/dev/null 2>&1; true`, 5_000).catch(() => undefined);
      await sandbox.startBackground(`PORT=${port} ${command} > ${DEV_LOG} 2>&1`);
      const sleep = ctx.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
      let status = "000";
      for (let i = 0; i < 20; i++) {
        await sleep(1500);
        const r = await sandbox.run(`curl -s -o /dev/null -m 3 -w '%{http_code}' http://127.0.0.1:${port}/ || true`, 10_000);
        status = r.stdout.trim() || "000";
        if (status !== "000") break;
      }
      const log = await sandbox.run(`tail -n 40 ${DEV_LOG} 2>/dev/null || true`, 10_000);
      const up = status !== "000";
      if (up) { state.previewPort = port; await ctx.onPreviewPort?.(port); }
      return { running: up, http_status: status, port, log: truncateOutput(log.stdout, limits.maxToolOutputChars / 2), diagnostics: up ? [] : extractDiagnostics(log.stdout), hint: up ? undefined : "Сервер не ответил за 30 секунд. Прочитай лог и исправь ошибку." };
    }
    case "read_dev_log": {
      const lines = optInt(args.lines, 1, 300, 80);
      const r = await sandbox.run(`tail -n ${lines} ${DEV_LOG} 2>/dev/null || echo '(лог пуст: dev-сервер не запускался)'`, 10_000);
      return { log: truncateOutput(r.stdout, limits.maxToolOutputChars), diagnostics: extractDiagnostics(r.stdout) };
    }
    case "finish_task": {
      const status = ["success", "partial", "failed"].includes(String(args.status)) ? (args.status as "success" | "partial" | "failed") : "partial";
      state.finish = { status, summary: str(args.summary, "summary").slice(0, 6000) };
      return { ok: true };
    }
    default:
      throw new Error(`Неизвестный инструмент: ${name}`);
  }
}
