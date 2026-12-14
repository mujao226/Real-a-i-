"use client";
import { useCallback, useEffect, useState } from "react";
import { api, type GitState } from "./lib";

const LETTER: Record<string, string> = { added: "A", modified: "M", deleted: "D", untracked: "U", renamed: "R", conflict: "!" };

type Props = { projectId: string; enabled: boolean; refreshKey: number; onChanged: () => void };

export default function GitPanel({ projectId, enabled, refreshKey, onChanged }: Props) {
  const [state, setState] = useState<GitState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [diff, setDiff] = useState("");

  const load = useCallback(async () => {
    if (!enabled) return;
    try { setState(await api<GitState>(`/api/projects/${projectId}/git`)); setError(null); }
    catch (e) { setError(e instanceof Error ? e.message : "Ошибка Git"); }
  }, [projectId, enabled]);

  // Reload when the project, sandbox state or the files changed.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => { void load(); }, [load, refreshKey]);
  useEffect(() => {
    if (!selected || !enabled) return;
    let stop = false;
    api<{ diff: string }>(`/api/projects/${projectId}/git?diff=${encodeURIComponent(selected)}`).then((d) => { if (!stop) setDiff(d.diff); }).catch((e) => { if (!stop) setDiff(String(e.message)); });
    return () => { stop = true; };
  }, [selected, projectId, enabled, refreshKey]);
  /* eslint-enable react-hooks/set-state-in-effect */

  async function act(json: Record<string, unknown>) {
    setBusy(true); setError(null);
    try { await api(`/api/projects/${projectId}/git`, { method: "POST", json }); await load(); onChanged(); }
    catch (e) { setError(e instanceof Error ? e.message : "Ошибка Git"); }
    finally { setBusy(false); }
  }

  async function commit(e: React.FormEvent) { e.preventDefault(); if (!message.trim()) return; await act({ action: "commit", message: message.trim() }); setMessage(""); setSelected(null); setDiff(""); }

  if (!enabled) return <div className="st-empty">Запустите Sandbox, чтобы работать с Git.</div>;
  return <>
    <div className="st-title"><span className="grow">Git{state?.branch ? ` · ${state.branch}` : ""}</span><button className="st-icon" aria-label="Обновить" onClick={() => void load()}>⟳</button></div>
    <div className="st-scroll">
      {error && <div className="st-err" style={{ padding: 10 }}>{error}</div>}
      {state && !state.initialized && <div className="st-empty" style={{ display: "grid", gap: 10 }}><span>Репозиторий не создан. Инициализация создаст .gitignore и первый коммит.</span><button className="st-btn" disabled={busy} onClick={() => act({ action: "init" })}>Инициализировать Git</button></div>}
      {state?.initialized && <>
        <form onSubmit={commit} style={{ padding: 8, display: "grid", gap: 6 }}>
          <input className="st-input" placeholder="Сообщение коммита" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={500} />
          <button className="st-btn" disabled={busy || !message.trim() || !state.files.length}>Закоммитить все ({state.files.length})</button>
        </form>
        <div className="st-title">Изменения</div>
        {!state.files.length && <div style={{ padding: 10, color: "var(--muted)" }}>Нет изменений.</div>}
        {state.files.map((f) => <div key={f.path} className={`st-tree-row${selected === f.path ? " active" : ""}`} onClick={() => setSelected(selected === f.path ? null : f.path)}>
          <span className={f.status === "deleted" || f.status === "conflict" ? "st-err" : f.status === "modified" ? "st-warn" : "st-ok"} style={{ width: 14 }}>{LETTER[f.status]}</span><span title={f.path} style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{f.path}</span>
          <button className="st-icon del" title="Отменить изменения" aria-label={`Отменить изменения ${f.path}`} onClick={(e) => { e.stopPropagation(); if (confirm(`Отменить изменения в ${f.path}? Это необратимо.`)) void act({ action: "discard", path: f.path }); }}>↺</button>
        </div>)}
        {selected && <pre className="st-mono" style={{ margin: 0, padding: 8, borderTop: "1px solid var(--line)", overflowX: "auto", whiteSpace: "pre" }}>{diff ? diff.split("\n").map((l, i) => <div key={i} className={l.startsWith("+") && !l.startsWith("+++") ? "st-diff-add" : l.startsWith("-") && !l.startsWith("---") ? "st-diff-del" : l.startsWith("@@") ? "st-diff-hunk" : ""}>{l || " "}</div>) : "Нет различий."}</pre>}
        {state.commits && state.commits.length > 0 && <><div className="st-title">История</div>{state.commits.map((c) => <div key={c.hash} style={{ padding: "5px 10px" }} title={`${c.author} · ${c.date}`}><span className="st-mono" style={{ color: "var(--accent2)" }}>{c.hash.slice(0, 7)}</span> {c.subject}</div>)}</>}
      </>}
    </div>
  </>;
}
