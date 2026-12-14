import { describe, expect, it } from "vitest";
import { runAgent, compactMessages, estimateChars, type RunStore, type StepType } from "@/lib/agent/engine";
import { executeAgentTool, newToolState } from "@/lib/agent/execute-tool";
import { resolveLimits } from "@/lib/agent/limits";
import { extractDiagnostics, truncateOutput } from "@/lib/agent/diagnostics";
import { withRetry, isRetryable } from "@/lib/ai/retry";
import { estimateCostUsd } from "@/lib/ai/pricing";
import { toResponsesInput } from "@/lib/ai/openai-provider";
import { toAnthropicMessages } from "@/lib/ai/anthropic-provider";
import type { AIProvider, ChatOptions, ChatReply, Msg } from "@/lib/ai/types";
import type { SandboxAdapter } from "@/lib/sandbox/types";

// ---------- fakes ----------
class FakeSandbox implements SandboxAdapter {
  id = "fake"; files = new Map<string, string>(); commands: string[] = []; cmdResults: Array<(c: string) => { stdout?: string; stderr?: string; exitCode: number } | undefined> = [];
  constructor(files: Record<string, string> = {}) { for (const [k, v] of Object.entries(files)) this.files.set(k, v); }
  async writeFile(p: string, c: string) { this.files.set(p, c); }
  async readFile(p: string) { const v = this.files.get(p); if (v === undefined) throw new Error("not found: " + p); return v; }
  async deleteFile(p: string) { this.files.delete(p); }
  async listFiles() { return [...this.files.keys()]; }
  async run(command: string) {
    this.commands.push(command);
    for (const f of this.cmdResults) { const r = f(command); if (r) return { stdout: r.stdout ?? "", stderr: r.stderr ?? "", exitCode: r.exitCode }; }
    if (command.startsWith("grep -rlIF")) { const needle = /-e '([^']+)'/.exec(command)?.[1] ?? ""; return { stdout: [...this.files].filter(([, v]) => v.includes(needle)).map(([k]) => "./" + k).join("\n"), stderr: "", exitCode: 0 }; }
    return { stdout: "", stderr: "", exitCode: 0 };
  }
  async startBackground() {}
  getPreviewUrl() { return ""; }
  async kill() {}
}
class MemStore implements RunStore {
  steps: Array<{ id: string; type: StepType; name?: string; output?: string; ok?: boolean }> = []; run: Record<string, unknown> = {}; cancel = false;
  async addStep(s: { type: StepType; name?: string; output?: string; ok?: boolean }) { const id = String(this.steps.length + 1); this.steps.push({ id, ...s }); return id; }
  async updateStep(id: string, p: { output?: string; ok?: boolean }) { Object.assign(this.steps.find((s) => s.id === id)!, p); }
  async updateRun(p: Record<string, unknown>) { Object.assign(this.run, p); }
  async isCancelRequested() { return this.cancel; }
}
type Script = Array<(o: ChatOptions) => Partial<ChatReply> | Promise<Partial<ChatReply>>>;
function scripted(script: Script): AIProvider & { calls: ChatOptions[] } {
  let i = 0; const calls: ChatOptions[] = [];
  return { name: "fake", calls, async chat(o) { calls.push(o); const f = script[Math.min(i++, script.length - 1)]; const r = await f(o); return { text: "", toolCalls: [], usage: { inputTokens: 10, outputTokens: 5 }, model: "fake-model", ...r }; } };
}
const call = (name: string, args: Record<string, unknown>, id = Math.random().toString(36).slice(2)) => ({ id, name, arguments: args });
const limits = () => resolveLimits({}, {});
const deps = (provider: AIProvider, sandbox: SandboxAdapter, store: MemStore, extra = {}) => ({ provider, sandbox, store, limits: limits(), sleep: async () => undefined, retryBaseMs: 1, ...extra });

describe("agent engine", () => {
  it("plans, edits, verifies with build, finishes", async () => {
    const sb = new FakeSandbox({ "package.json": JSON.stringify({ scripts: { build: "x" } }) });
    const store = new MemStore();
    const p = scripted([
      () => ({ toolCalls: [call("update_plan", { tasks: [{ id: "1", title: "create page", status: "in_progress" }] }), call("write_file", { path: "index.js", content: "console.log(1)" })] }),
      () => ({ toolCalls: [call("finish_task", { status: "success", summary: "done" })] })
    ]);
    const r = await runAgent(deps(p, sb, store), [], "make it");
    expect(r.status).toBe("succeeded");
    expect(r.editedFiles).toEqual(["index.js"]);
    expect(sb.commands).toContain("npm run build");               // result was verified independently of the model
    expect(store.steps.some((s) => s.type === "verify" && s.ok)).toBe(true);
    expect(store.run.plan).toEqual([{ id: "1", title: "create page", status: "in_progress" }]);
    expect(r.usage).toEqual({ inputTokens: 20, outputTokens: 10 });
  });

  it("feeds a failing verification back to the model and fixes it (bounded loop)", async () => {
    const sb = new FakeSandbox({ "package.json": JSON.stringify({ scripts: { build: "x" } }) });
    let builds = 0;
    sb.cmdResults.push((c) => c === "npm run build" ? (++builds === 1 ? { exitCode: 1, stderr: "src/a.ts(3,5): error TS2322: bad type" } : { exitCode: 0 }) : undefined);
    const store = new MemStore();
    const p = scripted([
      () => ({ toolCalls: [call("write_file", { path: "src/a.ts", content: "bad" }), call("finish_task", { status: "success", summary: "ok" })] }),
      (o) => { expect(JSON.stringify(o.messages.at(-1))).toContain("TS2322"); return { toolCalls: [call("write_file", { path: "src/a.ts", content: "good" }), call("finish_task", { status: "success", summary: "fixed" })] }; }
    ]);
    const r = await runAgent(deps(p, sb, store), [], "go");
    expect(r.status).toBe("succeeded");
    expect(r.summary).toBe("fixed");
    expect(builds).toBe(2);
  });

  it("gives up with partial after verify budget, never claims success", async () => {
    const sb = new FakeSandbox({ "package.json": JSON.stringify({ scripts: { build: "x" } }) });
    sb.cmdResults.push((c) => c === "npm run build" ? { exitCode: 1, stderr: "boom" } : undefined);
    const store = new MemStore();
    const p = scripted([() => ({ toolCalls: [call("write_file", { path: "a.js", content: String(Math.random()) }), call("finish_task", { status: "success", summary: "claimed ok" })] })]);
    const r = await runAgent({ ...deps(p, sb, store), limits: resolveLimits({ maxVerifyLoops: 2 }, {}) }, [], "go");
    expect(r.status).toBe("partial");
    expect(r.stopReason).toBe("verification_failed");
  });

  it("stops repeating the same failing command (fix-attempt budget)", async () => {
    const sb = new FakeSandbox(); sb.cmdResults.push((c) => c === "npm test" ? { exitCode: 1, stderr: "FAIL a" } : undefined);
    const store = new MemStore();
    const p = scripted([(o) => (o.messages.length > 14 ? { toolCalls: [call("finish_task", { status: "failed", summary: "stuck" })] } : { toolCalls: [call("run_command", { command: "npm test" })] })]);
    const r = await runAgent({ ...deps(p, sb, store), limits: resolveLimits({ maxFixAttempts: 3 }, {}) }, [], "go");
    expect(sb.commands.filter((c) => c === "npm test")).toHaveLength(3);
    expect(store.steps.some((s) => s.output?.includes("budget_exhausted"))).toBe(true);
    expect(r.status).toBe("failed");
  });

  it("requests forced tool use and nudges a model that only announces an action", async () => {
    const sb = new FakeSandbox(); const store = new MemStore();
    const p = scripted([() => ({ text: "Проверю каталог проекта." }), () => ({ toolCalls: [call("list_files", {})] }), () => ({ toolCalls: [call("finish_task", { status: "success", summary: "ok" })] })]);
    const r = await runAgent(deps(p, sb, store), [], "x");
    expect(p.calls.every((c) => c.requireTool === true)).toBe(true);
    expect(store.steps.some((s) => s.name === "nudge")).toBe(true);
    expect(r.toolCalls).toBe(2); expect(r.summary).toBe("ok");
  });

  it("enforces round limit", async () => {
    const sb = new FakeSandbox(); const store = new MemStore();
    const p = scripted([() => ({ toolCalls: [call("list_files", {})] })]);
    const r = await runAgent({ ...deps(p, sb, store), limits: resolveLimits({ maxRounds: 3 }, {}) }, [], "loop");
    expect(r.rounds).toBe(3); expect(r.status).toBe("partial"); expect(r.stopReason).toMatch(/число шагов/);
  });

  it("enforces token limit and duration limit", async () => {
    const mk = (lim: object, now?: () => number) => { const sb = new FakeSandbox(); const store = new MemStore(); const p = scripted([() => ({ toolCalls: [call("list_files", {})], usage: { inputTokens: 600, outputTokens: 0 } })]); return runAgent({ ...deps(p, sb, store), limits: resolveLimits(lim, {}), now }, [], "x"); };
    expect((await mk({ maxTotalTokens: 1000 })).stopReason).toMatch(/токенов/);
    let t = 0; expect((await mk({ maxDurationMs: 5000 }, () => (t += 3000))).stopReason).toMatch(/время/);
  });

  it("cancels between steps", async () => {
    const sb = new FakeSandbox(); const store = new MemStore();
    const p = scripted([() => { store.cancel = true; return { toolCalls: [call("write_file", { path: "a", content: "1" })] }; }]);
    const r = await runAgent(deps(p, sb, store), [], "x");
    expect(r.status).toBe("cancelled");
    expect(sb.files.has("a")).toBe(false);   // tool call after the cancel request is not executed
  });

  it("cancels via abort signal during a model call", async () => {
    const ac = new AbortController(); const sb = new FakeSandbox(); const store = new MemStore();
    const p: AIProvider = { name: "x", chat: (o) => new Promise((_, rej) => { o.signal!.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }))); setTimeout(() => ac.abort(), 5); }) };
    expect((await runAgent(deps(p, sb, store, { signal: ac.signal }), [], "x")).status).toBe("cancelled");
  });

  it("retries transient provider errors and reports permanent ones", async () => {
    const sb = new FakeSandbox(); let n = 0; const store = new MemStore();
    const flaky: AIProvider = { name: "f", async chat() { if (++n < 3) throw Object.assign(new Error("rate limited"), { status: 429 }); return { text: "hi", toolCalls: [], usage: { inputTokens: 1, outputTokens: 1 }, model: "m" }; } };
    const ok = await runAgent(deps(flaky, sb, store), [], "x");
    expect(ok.status).toBe("succeeded"); expect(n).toBe(3); expect(store.steps.filter((s) => s.name === "retry")).toHaveLength(2);
    const bad: AIProvider = { name: "b", async chat() { throw Object.assign(new Error("invalid api key sk-abcdefghijklmnop1234"), { status: 401 }); } };
    const r = await runAgent(deps(bad, sb, new MemStore()), [], "x");
    expect(r.status).toBe("failed"); expect(r.summary).not.toContain("abcdefghijklmnop");
  });

  it("streams text deltas into a single step", async () => {
    const sb = new FakeSandbox(); const store = new MemStore();
    const p: AIProvider = { name: "s", async chat(o) { o.onTextDelta?.("Hel"); o.onTextDelta?.("lo"); await new Promise((r) => setTimeout(r, 5)); return { text: "Hello", toolCalls: [], usage: { inputTokens: 1, outputTokens: 1 }, model: "m" }; } };
    await runAgent(deps(p, sb, store), [], "x");
    expect(store.steps.filter((s) => s.type === "text")).toHaveLength(1);
    expect(store.steps.find((s) => s.type === "text")!.output).toBe("Hello");
  });
});

describe("tools", () => {
  const ctx = (sb: FakeSandbox) => ({ sandbox: sb, limits: limits(), state: newToolState(), sleep: async () => undefined });
  it("edit_file requires a unique match", async () => {
    const sb = new FakeSandbox({ "a.txt": "x y x" }); const c = ctx(sb);
    await expect(executeAgentTool(c, "edit_file", { path: "a.txt", old_string: "x", new_string: "z" })).rejects.toThrow(/2 раз/);
    await expect(executeAgentTool(c, "edit_file", { path: "a.txt", old_string: "q", new_string: "z" })).rejects.toThrow(/не найден/);
    await executeAgentTool(c, "edit_file", { path: "a.txt", old_string: "y", new_string: "z" });
    expect(sb.files.get("a.txt")).toBe("x z x");
  });
  it("delete_file refuses when referenced or protected, force overrides", async () => {
    const sb = new FakeSandbox({ "src/util.ts": "x", "src/app.ts": "import './util'", "package.json": "{}" }); const c = ctx(sb);
    const r1 = await executeAgentTool(c, "delete_file", { path: "src/util.ts" });
    expect(r1.deleted).toBe(false); expect(r1.referencedBy).toEqual(["src/app.ts"]);
    expect((await executeAgentTool(c, "delete_file", { path: "package.json" })).deleted).toBe(false);
    expect((await executeAgentTool(c, "delete_file", { path: "src/util.ts", force: true })).deleted).toBe(true);
    expect(sb.files.has("src/util.ts")).toBe(false);
  });
  it("rejects traversal and .git writes, quotes search queries", async () => {
    const sb = new FakeSandbox(); const c = ctx(sb);
    await expect(executeAgentTool(c, "write_file", { path: "../x", content: "" })).rejects.toThrow();
    await expect(executeAgentTool(c, "write_file", { path: ".git/hooks/pre-commit", content: "" })).rejects.toThrow();
    await executeAgentTool(c, "search_code", { query: "a'; rm -rf / #" });
    expect(sb.commands[0]).toContain(`-e 'a'\\''; rm -rf / #'`);
    await expect(executeAgentTool(c, "search_code", { query: "x", path: "../.." })).rejects.toThrow();
  });
  it("read_file supports line ranges on big files", async () => {
    const sb = new FakeSandbox({ "big.txt": Array.from({ length: 1000 }, (_, i) => `line${i + 1}`).join("\n") });
    const r = await executeAgentTool(ctx(sb), "read_file", { path: "big.txt", start_line: 500, end_line: 502 });
    expect(r.content).toBe("line500\nline501\nline502"); expect(r.total_lines).toBe(1000);
  });
  it("run_command returns structured diagnostics on failure", async () => {
    const sb = new FakeSandbox(); sb.cmdResults.push(() => ({ exitCode: 2, stderr: "src/x.ts(7,1): error TS2304: Cannot find name 'foo'." }));
    const r = await executeAgentTool(ctx(sb), "run_command", { command: "tsc" });
    expect(r.diagnostics).toEqual([{ file: "src/x.ts", line: 7, column: 1, code: "TS2304", message: "Cannot find name 'foo'." }]);
  });
  it("unknown tool throws", async () => { await expect(executeAgentTool(ctx(new FakeSandbox()), "rm_rf", {})).rejects.toThrow(/Неизвестный/); });
});

describe("helpers", () => {
  it("limits can only be tightened", () => {
    const l = resolveLimits({ maxRounds: 9999, maxToolCalls: 5 }, { AGENT_MAX_ROUNDS: "50" });
    expect(l.maxRounds).toBe(50); expect(l.maxToolCalls).toBe(5);
  });
  it("diagnostics parse several tools' formats", () => {
    const out = extractDiagnostics("\u001b[31m./src/a.tsx:3:9 - error TS2322: nope\u001b[0m\nModule not found: Can't resolve 'zzz'\nnpm error code ELIFECYCLE\nfoo.py:\n  File \"app.py\", line 12, in <module>");
    expect(out.map((d) => d.code || d.message.slice(0, 20))).toEqual(["TS2322", "Module not found: Ca", "npm error code ELIFE", "Python traceback"]);
  });
  it("truncate keeps head and tail", () => { const t = truncateOutput("A".repeat(1000) + "B".repeat(1000), 200); expect(t.startsWith("A")).toBe(true); expect(t.endsWith("B")).toBe(true); expect(t.length).toBeLessThan(260); });
  it("compaction drops oldest tool output but keeps recent", () => {
    const msgs: Msg[] = [{ role: "user", content: "task" }];
    for (let i = 0; i < 20; i++) { msgs.push({ role: "assistant", content: "", toolCalls: [{ id: "c" + i, name: "x", arguments: {} }] }, { role: "tool", results: [{ id: "c" + i, name: "x", output: "z".repeat(5000) }] }); }
    const out = compactMessages(msgs, 50_000);
    expect(estimateChars(out)).toBeLessThanOrEqual(50_000 + 1000);
    expect((out[2] as { results: Array<{ output: string }> }).results[0].output).toMatch(/опущен/);
    expect((out.at(-1) as { results: Array<{ output: string }> }).results[0].output.length).toBe(5000);
    expect((msgs[2] as { results: Array<{ output: string }> }).results[0].output.length).toBe(5000); // original untouched
  });
  it("withRetry stops on non-retryable and honours max retries", async () => {
    let n = 0; await expect(withRetry(async () => { n++; throw Object.assign(new Error("x"), { status: 400 }); }, { sleep: async () => undefined })).rejects.toThrow(); expect(n).toBe(1);
    n = 0; await expect(withRetry(async () => { n++; throw Object.assign(new Error("x"), { status: 503 }); }, { retries: 2, sleep: async () => undefined })).rejects.toThrow(); expect(n).toBe(3);
    expect(isRetryable(new Error("fetch failed"))).toBe(true);
  });
  it("cost is unknown until prices are configured", () => {
    expect(estimateCostUsd({ inputTokens: 1e6, outputTokens: 1e6 }, {})).toBeNull();
    expect(estimateCostUsd({ inputTokens: 1e6, outputTokens: 5e5 }, { AGENT_PRICE_INPUT_PER_MTOK: "3", AGENT_PRICE_OUTPUT_PER_MTOK: "15" })).toBeCloseTo(10.5);
  });
  it("neutral messages convert to both provider formats", () => {
    const m: Msg[] = [{ role: "user", content: "hi" }, { role: "assistant", content: "ok", toolCalls: [{ id: "c1", name: "list_files", arguments: { path: "." } }] }, { role: "tool", results: [{ id: "c1", name: "list_files", output: "{}" }] }];
    expect(toResponsesInput(m)).toEqual([{ role: "user", content: "hi" }, { role: "assistant", content: "ok" }, { type: "function_call", call_id: "c1", name: "list_files", arguments: '{"path":"."}' }, { type: "function_call_output", call_id: "c1", output: "{}" }]);
    const a = toAnthropicMessages(m);
    expect(a[1].content).toEqual([{ type: "text", text: "ok" }, { type: "tool_use", id: "c1", name: "list_files", input: { path: "." } }]);
    expect(a[2]).toEqual({ role: "user", content: [{ type: "tool_result", tool_use_id: "c1", content: "{}" }] });
  });
});

describe("extractDiagnostics node syntax error", () => {
  it("attaches the path:line printed before the code frame", () => {
    const out = "\n/home/user/project/src/bad.js:1\nlet x = ;\n        ^\n\nSyntaxError: Unexpected token ';'\n    at wrapSafe (node:internal)\n";
    expect(extractDiagnostics(out)[0]).toMatchObject({ file: "src/bad.js", line: 1, message: "SyntaxError: Unexpected token ';'" });
  });
});
