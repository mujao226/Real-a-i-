"use client";
import { useEffect, useRef, useState } from "react";
import { api, type Diagnostic } from "./lib";

type BottomTab = "terminal" | "console" | "build" | "problems";
type TermLine = { kind: "cmd" | "out" | "err" | "info"; text: string };
type BuildResult = { task: string; ok: boolean; exitCode: number | null; output: string; durationMs: number };

type Props = { projectId: string; enabled: boolean; diagnostics: Diagnostic[]; onDiagnostics: (d: Diagnostic[]) => void; onOpenFile: (path: string, line?: number) => void; onFilesChanged: () => void };

export default function BottomPanel({ projectId, enabled, diagnostics, onDiagnostics, onOpenFile, onFilesChanged }: Props) {
  const [tab, setTab] = useState<BottomTab>("terminal");
  const [lines, setLines] = useState<TermLine[]>([{ kind: "info", text: "Терминал выполняет одну команду за раз в /home/user/project (без интерактивного ввода)." }]);
  const [cmd, setCmd] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [running, setRunning] = useState(false);
  const [consoleLog, setConsoleLog] = useState("");
  const [build, setBuild] = useState<BuildResult | null>(null);
  const [buildBusy, setBuildBusy] = useState<string | null>(null);
  const [buildError, setBuildError] = useState<string | null>(null);
  const termEnd = useRef<HTMLDivElement>(null);

  useEffect(() => { termEnd.current?.scrollIntoView({ block: "end" }); }, [lines, tab]);

  useEffect(() => {
    if (tab !== "console" || !enabled) return;
    let stop = false;
    const load = async () => {
      try {
        const d = await api<{ log: string; diagnostics: Diagnostic[] }>(`/api/projects/${projectId}/logs?lines=300`);
        if (!stop) { setConsoleLog(d.log); }
      } catch (e) { if (!stop) setConsoleLog(`Не удалось получить логи: ${e instanceof Error ? e.message : "ошибка"}`); }
    };
    void load();
    const t = setInterval(load, 3000);
    return () => { stop = true; clearInterval(t); };
  }, [tab, enabled, projectId]);

  async function run(e: React.FormEvent) {
    e.preventDefault();
    const command = cmd.trim(); if (!command || running) return;
    setCmd(""); setHistIdx(-1); setHistory((h) => [command, ...h.filter((x) => x !== command)].slice(0, 100));
    if (command === "clear") { setLines([]); return; }
    setLines((l) => [...l, { kind: "cmd", text: command }]); setRunning(true);
    try {
      const r = await api<{ stdout: string; stderr: string; exitCode: number | null; durationMs: number }>(`/api/projects/${projectId}/terminal`, { method: "POST", json: { command } });
      setLines((l) => [...l, ...(r.stdout ? [{ kind: "out" as const, text: r.stdout.replace(/\n$/, "") }] : []), ...(r.stderr ? [{ kind: "err" as const, text: r.stderr.replace(/\n$/, "") }] : []), { kind: "info", text: `exit ${r.exitCode} · ${r.durationMs} мс` }]);
      onFilesChanged();
    } catch (err) { setLines((l) => [...l, { kind: "err", text: err instanceof Error ? err.message : "Ошибка" }]); }
    finally { setRunning(false); }
  }

  function onKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowUp" && history.length) { e.preventDefault(); const i = Math.min(histIdx + 1, history.length - 1); setHistIdx(i); setCmd(history[i]); }
    if (e.key === "ArrowDown") { e.preventDefault(); const i = histIdx - 1; setHistIdx(i); setCmd(i >= 0 ? history[i] : ""); }
  }

  async function runTask(task: "install" | "build" | "test") {
    setBuildBusy(task); setBuildError(null);
    try {
      const r = await api<BuildResult & { diagnostics: Diagnostic[] }>(`/api/projects/${projectId}/tasks`, { method: "POST", json: { task } });
      setBuild(r); onDiagnostics(r.diagnostics); onFilesChanged();
      if (r.diagnostics.length) setTab("problems");
    } catch (e) { setBuildError(e instanceof Error ? e.message : "Ошибка"); }
    finally { setBuildBusy(null); }
  }

  const tabs: [BottomTab, string][] = [["terminal", "Терминал"], ["console", "Консоль"], ["build", "Сборка"], ["problems", "Ошибки"]];
  return <div className="st-pane st-bottom">
    <div className="st-tabs" role="tablist">
      {tabs.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} className={`st-tab${tab === id ? " active" : ""}`} onClick={() => setTab(id)}>{label}{id === "problems" && diagnostics.length > 0 && <span className="st-badge">{diagnostics.length}</span>}</button>)}
    </div>
    {!enabled ? <div className="st-empty">Запустите Sandbox, чтобы пользоваться терминалом и логами.</div> : <>
      {tab === "terminal" && <div className="st-pane" style={{ flex: 1 }}>
        <div className="st-scroll st-mono" style={{ padding: 10 }}>
          {lines.map((l, i) => <div key={i} className={l.kind === "err" ? "st-err" : l.kind === "cmd" ? "st-ok" : ""} style={l.kind === "info" ? { color: "var(--muted)" } : undefined}>{l.kind === "cmd" ? `$ ${l.text}` : l.text}</div>)}
          {running && <div style={{ color: "var(--muted)" }}>выполняется…</div>}<div ref={termEnd} />
        </div>
        <form onSubmit={run} style={{ display: "flex", gap: 6, padding: 8, borderTop: "1px solid var(--line)" }}>
          <span className="st-mono st-ok" style={{ alignSelf: "center" }}>$</span>
          <input className="st-input st-mono" aria-label="Команда" value={cmd} onChange={(e) => setCmd(e.target.value)} onKeyDown={onKey} disabled={running} placeholder="npm install, ls, git status…" autoComplete="off" spellCheck={false} />
        </form>
      </div>}
      {tab === "console" && <pre className="st-scroll st-mono" style={{ margin: 0, padding: 10 }}>{consoleLog || "Лог dev-сервера пуст. Он появится после запуска предпросмотра агентом (start_preview)."}</pre>}
      {tab === "build" && <div className="st-pane" style={{ flex: 1 }}>
        <div style={{ display: "flex", gap: 6, padding: 8, alignItems: "center", borderBottom: "1px solid var(--line)" }}>
          {(["install", "build", "test"] as const).map((t) => <button key={t} className="st-btn ghost" disabled={buildBusy !== null} onClick={() => runTask(t)}>{buildBusy === t ? "…" : t === "install" ? "npm install" : t === "build" ? "npm run build" : "npm test"}</button>)}
          {build && <span className={build.ok ? "st-ok" : "st-err"}>{build.task}: {build.ok ? "успешно" : `ошибка (exit ${build.exitCode})`} · {(build.durationMs / 1000).toFixed(1)} с</span>}
        </div>
        <pre className="st-scroll st-mono" style={{ margin: 0, padding: 10 }}>{buildError ? <span className="st-err">{buildError}</span> : build ? build.output || "(нет вывода)" : "Запустите установку, сборку или тесты. Ошибки компиляции попадут во вкладку «Ошибки»."}</pre>
      </div>}
      {tab === "problems" && <div className="st-scroll">
        {!diagnostics.length ? <div className="st-empty">Ошибок нет. Они появляются после неудачной сборки или тестов.</div>
          : diagnostics.map((d, i) => <div key={i} className="st-tree-row st-mono" style={{ alignItems: "flex-start" }} onClick={() => d.file && onOpenFile(d.file, d.line)}>
            <span className="st-err">✕</span><span>{d.code ? `${d.code}: ` : ""}{d.message}{d.file && <span style={{ color: "var(--muted)" }}>{`  ${d.file}${d.line ? `:${d.line}` : ""}`}</span>}</span></div>)}
      </div>}
    </>}
  </div>;
}
