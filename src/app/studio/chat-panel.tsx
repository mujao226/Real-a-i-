"use client";
import { useEffect, useRef } from "react";
import type { Message, PlanTask, RunInfo, Step } from "./lib";

type Props = { messages: Message[]; steps: Step[]; runInfo: RunInfo | null; busy: boolean; canCancel: boolean; prompt: string; provider: string; disabledReason: string | null; onPrompt: (v: string) => void; onProvider: (v: string) => void; onSend: () => void; onCancel: () => void };

const mark = (s: string) => (s === "done" ? "✓" : s === "in_progress" ? "▶" : s === "blocked" ? "✗" : "○");

function stepLine(st: Step) {
  if (st.type === "text") return st.output || "…";
  const label = st.type === "verify" ? "проверка" : st.type === "plan" ? "план" : st.type === "system" || st.type === "error" ? st.type : "инструмент";
  const target = st.input?.path ? ` ${String(st.input.path)}` : st.input?.command ? ` $ ${String(st.input.command).slice(0, 80)}` : "";
  const state = st.ok === true ? " ✓" : st.ok === false ? " ✗" : "";
  const extra = st.type === "system" || st.type === "error" ? `: ${(st.output || "").slice(0, 160)}` : "";
  return `${label} ${st.name ?? ""}${target}${state}${extra}`;
}

export default function ChatPanel({ messages, steps, runInfo, busy, canCancel, prompt, provider, disabledReason, onPrompt, onProvider, onSend, onCancel }: Props) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages.length, steps]);
  const plan: PlanTask[] = runInfo?.plan ?? [];
  return <div className="st-pane pane-chat" style={{ flex: 1 }}>
    <div className="st-title"><span className="grow">AI-агент</span>
      <select aria-label="Провайдер" className="st-input" style={{ width: "auto", padding: "2px 6px" }} value={provider} onChange={(e) => onProvider(e.target.value)} disabled={busy}><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option></select>
    </div>
    <div className="st-scroll" style={{ padding: 10, display: "grid", alignContent: "start", gap: 8 }}>
      {!messages.length && !busy && <div className="st-msg" style={{ color: "var(--muted)" }}>История пуста. Запустите Sandbox и опишите, что нужно создать или изменить.</div>}
      {messages.map((m) => <div key={m.id} className={`st-msg${m.role === "user" ? " user" : ""}`}><div style={{ color: m.role === "user" ? "var(--accent2)" : "var(--ok)", fontSize: 10, fontWeight: 700, marginBottom: 4 }}>{m.role === "user" ? "ВЫ" : "FORGEAI"}</div><div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", lineHeight: 1.5 }}>{m.content}</div></div>)}
      {(busy || steps.length > 0) && <div className="st-msg" style={{ borderColor: "#3b2f66" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}><strong style={{ color: "var(--accent2)" }}>Выполнение{runInfo ? ` · ${runInfo.status}` : ""}</strong>{canCancel && <button type="button" className="st-btn danger" onClick={onCancel}>Отменить</button>}</div>
        {plan.length > 0 && <ul style={{ margin: "0 0 6px", paddingLeft: 18 }}>{plan.map((t) => <li key={t.id}>{mark(t.status)} {t.title}</li>)}</ul>}
        <div className="st-mono" style={{ display: "grid", gap: 2, color: "var(--muted)" }}>{steps.map((st) => <div key={st.id} className={st.ok === false ? "st-err" : undefined}>{stepLine(st)}</div>)}</div>
        {runInfo && <div style={{ color: "var(--muted)", marginTop: 6, fontSize: 11 }}>шагов: {runInfo.rounds} · инструментов: {runInfo.toolCalls} · токены: {runInfo.inputTokens} / {runInfo.outputTokens}{runInfo.costUsd != null ? ` · $${runInfo.costUsd.toFixed(4)}` : ""}</div>}
      </div>}
      <div ref={end} />
    </div>
    <form onSubmit={(e) => { e.preventDefault(); onSend(); }} style={{ padding: 8, borderTop: "1px solid var(--line)", display: "grid", gap: 6 }}>
      <textarea className="st-input" rows={3} value={prompt} onChange={(e) => onPrompt(e.target.value)} disabled={busy || !!disabledReason} placeholder={disabledReason ?? "Опишите задачу. Ctrl+Enter — отправить"} maxLength={8000}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onSend(); } }} />
      <button className="st-btn" disabled={busy || !!disabledReason || !prompt.trim()}>{busy ? "Агент работает…" : "Отправить"}</button>
    </form>
  </div>;
}
