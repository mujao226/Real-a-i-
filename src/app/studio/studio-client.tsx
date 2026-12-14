"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import "./studio.css";
import { api, type Diagnostic, type Message, type Project, type RunInfo, type Step, type Tab } from "./lib";
import FileTree from "./file-tree";
import EditorPane from "./editor-pane";
import BottomPanel from "./bottom-panel";
import GitPanel from "./git-panel";
import ChatPanel from "./chat-panel";
import PreviewPane from "./preview-pane";

type Pane = "files" | "editor" | "console" | "preview" | "chat" | "git";
const EDIT_TOOLS = new Set(["write_file", "edit_file", "delete_file", "run_command"]);

export default function StudioClient() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [active, setActive] = useState<Project | null>(null);
  const [notice, setNotice] = useState("Загружаю проекты…");
  const [name, setName] = useState("");
  const [busyProject, setBusyProject] = useState(false);
  const [sandboxReady, setSandboxReady] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [files, setFiles] = useState<string[]>([]);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [goto, setGoto] = useState<{ path: string; line: number; n: number } | null>(null);
  const [gitKey, setGitKey] = useState(0);
  const [leftTab, setLeftTab] = useState<"files" | "git">("files");
  const [pane, setPane] = useState<Pane>("chat");
  // agent
  const [messages, setMessages] = useState<Message[]>([]);
  const [prompt, setPrompt] = useState("");
  const [provider, setProvider] = useState("openai");
  const [busy, setBusy] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [runInfo, setRunInfo] = useState<RunInfo | null>(null);

  const sourceRef = useRef<EventSource | null>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tabsRef = useRef<Tab[]>([]);
  const activeIdRef = useRef<string | null>(null);
  useEffect(() => { tabsRef.current = tabs; activeIdRef.current = active?.id ?? null; });

  const projectId = active?.id ?? null;
  const dirty = new Set(tabs.filter((t) => t.content !== t.saved).map((t) => t.path));

  const refreshFiles = useCallback(async () => {
    const id = activeIdRef.current; if (!id) return;
    try {
      const d = await api<{ files: string[] }>(`/api/projects/${id}/files`);
      if (activeIdRef.current === id) setFiles(d.files);
    } catch { /* sandbox may be gone; the notice is set by the action that needs it */ }
  }, []);

  /** Files changed on the sandbox side (agent, terminal, build): refresh tree, git and any open clean tab. */
  const filesChanged = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(async () => {
      const id = activeIdRef.current; if (!id) return;
      await refreshFiles(); setGitKey((k) => k + 1);
      for (const t of tabsRef.current.filter((x) => x.content === x.saved && !x.loading && !x.error)) {
        try {
          const d = await api<{ content: string }>(`/api/projects/${id}/files?path=${encodeURIComponent(t.path)}`);
          setTabs((old) => old.map((x) => (x.path === t.path && x.content === x.saved && x.saved !== d.content ? { ...x, content: d.content, saved: d.content } : x)));
        } catch {
          setTabs((old) => old.map((x) => (x.path === t.path && x.content === x.saved ? { ...x, error: "Файл удалён или недоступен." } : x)));
        }
      }
    }, 600);
  }, [refreshFiles]);

  const loadPreview = useCallback(async (id: string) => {
    try { const d = await api<{ url: string }>(`/api/projects/${id}/preview`, { method: "POST" }); if (activeIdRef.current === id) setPreviewUrl(d.url); }
    catch { if (activeIdRef.current === id) setPreviewUrl(null); }
  }, []);

  /* eslint-disable react-hooks/exhaustive-deps */
  useEffect(() => {
    api<{ projects: Project[] }>("/api/projects").then((d) => {
      setProjects(d.projects);
      if (d.projects.length) setActive(d.projects[0]);
      setNotice(d.projects.length ? "Проекты загружены" : "Создайте первый проект, чтобы начать.");
    }).catch((e) => setNotice(e.message));
  }, []);

  useEffect(() => {
    if (!projectId) return;
    sourceRef.current?.close();
    setTabs([]); setActivePath(null); setFiles([]); setDiagnostics([]); setSteps([]); setRunInfo(null); setRunId(null); setBusy(false); setPreviewUrl(null);
    const ready = active?.sandbox?.status === "running";
    setSandboxReady(ready);
    api<{ messages: Message[] }>(`/api/projects/${projectId}/messages`).then((d) => setMessages(d.messages)).catch((e) => setNotice(e.message));
    // Resume a run that is still in progress (page reload during a task).
    api<{ runs: { id: string; status: string }[] }>(`/api/projects/${projectId}/agent`).then((d) => {
      const live = d.runs.find((r) => r.status === "queued" || r.status === "running");
      if (live) { setBusy(true); setRunId(live.id); follow(projectId, live.id); }
    }).catch(() => undefined);
  }, [projectId]);

  useEffect(() => {
    if (!projectId || !sandboxReady) return;
    void refreshFiles(); void loadPreview(projectId);
  }, [projectId, sandboxReady]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (tabsRef.current.some((t) => t.content !== t.saved)) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => { window.removeEventListener("beforeunload", warn); sourceRef.current?.close(); };
  }, []);
  /* eslint-enable react-hooks/exhaustive-deps */

  async function createProject(e: React.FormEvent) {
    e.preventDefault(); if (!name.trim()) return;
    setBusyProject(true); setNotice("Создаю проект…");
    try {
      const d = await api<{ project: Project }>("/api/projects", { method: "POST", json: { name: name.trim() } });
      setName(""); setProjects((old) => [d.project, ...old]); setActive(d.project); setNotice("Проект создан");
    } catch (err) { setNotice(err instanceof Error ? err.message : "Ошибка"); } finally { setBusyProject(false); }
  }

  async function startSandbox() {
    if (!active) return; setBusyProject(true); setNotice("Запускаю изолированную среду E2B…");
    try {
      await api(`/api/projects/${active.id}/sandbox`, { method: "POST" });
      setActive({ ...active, sandbox: { status: "running", previewPort: 3000 } }); setSandboxReady(true); setNotice("Sandbox работает");
    } catch (err) { setNotice(err instanceof Error ? err.message : "Не удалось запустить Sandbox"); } finally { setBusyProject(false); }
  }

  // ---- editor ----
  async function openFile(path: string, line?: number) {
    if (!projectId) return;
    setPane("editor"); setActivePath(path);
    if (line) setGoto({ path, line, n: Date.now() });
    if (tabsRef.current.some((t) => t.path === path)) return;
    setTabs((old) => [...old, { path, content: "", saved: "", loading: true }]);
    try {
      const d = await api<{ content: string }>(`/api/projects/${projectId}/files?path=${encodeURIComponent(path)}`);
      setTabs((old) => old.map((t) => (t.path === path ? { ...t, content: d.content, saved: d.content, loading: false } : t)));
    } catch (err) {
      setTabs((old) => old.map((t) => (t.path === path ? { ...t, loading: false, error: err instanceof Error ? err.message : "Не удалось открыть файл" } : t)));
    }
  }

  async function saveFile(path: string) {
    const tab = tabsRef.current.find((t) => t.path === path); if (!tab || !projectId) return;
    try {
      await api(`/api/projects/${projectId}/files`, { method: "PUT", json: { path, content: tab.content } });
      setTabs((old) => old.map((t) => (t.path === path ? { ...t, saved: tab.content } : t)));
      setNotice(`Сохранено: ${path}`); setGitKey((k) => k + 1);
    } catch (err) { setNotice(err instanceof Error ? err.message : "Не удалось сохранить"); }
  }

  function closeTab(path: string) {
    setTabs((old) => { const next = old.filter((t) => t.path !== path); if (activePath === path) setActivePath(next.length ? next[next.length - 1].path : null); return next; });
  }

  async function createFile(path: string) {
    if (!projectId) return;
    try { await api(`/api/projects/${projectId}/files`, { method: "PUT", json: { path, content: "" } }); await refreshFiles(); setGitKey((k) => k + 1); await openFile(path); }
    catch (err) { setNotice(err instanceof Error ? err.message : "Не удалось создать файл"); }
  }

  async function deleteFile(path: string) {
    if (!projectId) return;
    try { await api(`/api/projects/${projectId}/files`, { method: "DELETE", json: { path } }); closeTab(path); await refreshFiles(); setGitKey((k) => k + 1); setNotice(`Удалено: ${path}`); }
    catch (err) { setNotice(err instanceof Error ? err.message : "Не удалось удалить файл"); }
  }

  // ---- agent ----
  function follow(id: string, run: string) {
    sourceRef.current?.close();
    const es = new EventSource(`/api/projects/${id}/agent/${run}/events`);
    sourceRef.current = es;
    es.addEventListener("step", (ev) => {
      const step = JSON.parse((ev as MessageEvent).data) as Step;
      setSteps((old) => { const i = old.findIndex((x) => x.id === step.id); if (i === -1) return [...old, step].sort((a, b) => a.seq - b.seq); const copy = old.slice(); copy[i] = step; return copy; });
      if (step.type === "tool" && step.ok !== null && step.ok !== undefined && EDIT_TOOLS.has(step.name ?? "")) filesChanged();
      if (step.name === "start_preview" && step.ok) void loadPreview(id);
    });
    es.addEventListener("run", (ev) => setRunInfo(JSON.parse((ev as MessageEvent).data) as RunInfo));
    es.addEventListener("done", (ev) => {
      const { status } = JSON.parse((ev as MessageEvent).data) as { status: string };
      es.close(); setBusy(false); setRunId(null); filesChanged(); void loadPreview(id);
      setNotice(status === "succeeded" ? "Задача выполнена" : status === "cancelled" ? "Задача отменена" : status === "partial" ? "Задача выполнена частично" : "Задача не выполнена");
      api<{ messages: Message[] }>(`/api/projects/${id}/messages`).then((d) => setMessages(d.messages)).catch(() => undefined);
    });
    es.onerror = () => { if (es.readyState === EventSource.CLOSED) { setBusy(false); setRunId(null); } };
  }

  async function sendPrompt() {
    if (!active || !prompt.trim() || busy) return;
    setBusy(true); setSteps([]); setRunInfo(null); setNotice("AI-агент запускается…");
    try {
      const d = await api<{ runId: string }>(`/api/projects/${active.id}/agent`, { method: "POST", json: { prompt: prompt.trim(), provider } });
      setPrompt(""); setRunId(d.runId); setNotice("AI-агент выполняет задачу…"); follow(active.id, d.runId);
    } catch (err) { setNotice(err instanceof Error ? err.message : "Ошибка агента"); setBusy(false); }
  }

  async function cancelRun() {
    if (!active || !runId) return;
    setNotice("Отменяю…");
    await api(`/api/projects/${active.id}/agent/${runId}`, { method: "DELETE" }).catch(() => undefined);
  }

  const disabledReason = !active ? "Сначала создайте проект" : !sandboxReady ? "Сначала запустите Sandbox" : null;
  const nav: [Pane, string][] = [["chat", "Чат"], ["files", "Файлы"], ["editor", "Код"], ["preview", "Превью"], ["console", "Консоль"], ["git", "Git"]];

  return <main className="st-root" data-pane={pane}>
    <header className="st-header">
      <Link href="/" className="st-logo">FORGEAI <span style={{ color: "var(--muted)", fontWeight: 500, letterSpacing: 0 }}>STUDIO</span></Link>
      <select className="st-input" aria-label="Проект" style={{ width: 170 }} value={active?.id ?? ""} onChange={(e) => setActive(projects.find((p) => p.id === e.target.value) ?? null)}>
        {!projects.length && <option value="">Нет проектов</option>}
        {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <form onSubmit={createProject} className="st-newproj" style={{ display: "flex", gap: 6 }}>
        <input className="st-input" aria-label="Название проекта" style={{ width: 150 }} placeholder="Новый проект" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="st-btn" disabled={busyProject || !name.trim()}>＋</button>
      </form>
      {active && (sandboxReady ? <span style={{ display: "flex", alignItems: "center", gap: 6 }}><span style={{ width: 8, height: 8, borderRadius: 8, background: "var(--ok)" }} />Sandbox</span>
        : <button className="st-btn" disabled={busyProject} onClick={startSandbox}>Запустить Sandbox</button>)}
      <span className="st-notice" role="status">{notice}</span>
      <Link href="/" className="st-hide-m" style={{ color: "var(--accent2)", textDecoration: "none" }}>На главную</Link>
    </header>

    <div className="st-body">
      <aside className="st-col st-left">
        <div className="st-tabs"><button className={`st-tab${leftTab === "files" ? " active" : ""}`} onClick={() => setLeftTab("files")}>Файлы</button><button className={`st-tab${leftTab === "git" ? " active" : ""}`} onClick={() => setLeftTab("git")}>Git{dirty.size > 0 ? "" : ""}</button></div>
        {leftTab === "files"
          ? <FileTree files={files} activePath={activePath} dirty={dirty} disabled={!sandboxReady} onOpen={openFile} onCreate={createFile} onDelete={deleteFile} onRefresh={refreshFiles} />
          : projectId && <GitPanel projectId={projectId} enabled={sandboxReady} refreshKey={gitKey} onChanged={filesChanged} />}
      </aside>

      <section className="st-col st-center">
        {!active ? <div className="st-empty"><div><h1 style={{ marginTop: 0 }}>Создайте приложение с ForgeAI</h1><p style={{ color: "var(--muted)" }}>Создайте проект в шапке, запустите Sandbox и опишите агенту, что построить.</p></div></div> : <>
          <EditorPane tabs={tabs} activePath={activePath} diagnostics={diagnostics} goto={goto} onSelect={setActivePath} onClose={closeTab}
            onChange={(p, v) => setTabs((old) => old.map((t) => (t.path === p ? { ...t, content: v } : t)))} onSave={saveFile} />
          {projectId && <BottomPanel projectId={projectId} enabled={sandboxReady} diagnostics={diagnostics} onDiagnostics={setDiagnostics} onOpenFile={openFile} onFilesChanged={filesChanged} />}
        </>}
      </section>

      <aside className="st-col st-right">
        <PreviewPane url={previewUrl} enabled={sandboxReady} onReload={() => projectId && void loadPreview(projectId)} />
        <ChatPanel messages={messages} steps={steps} runInfo={runInfo} busy={busy} canCancel={!!runId} prompt={prompt} provider={provider} disabledReason={disabledReason}
          onPrompt={setPrompt} onProvider={setProvider} onSend={sendPrompt} onCancel={cancelRun} />
      </aside>
    </div>

    <nav className="st-nav" aria-label="Разделы Studio">
      {nav.map(([id, label]) => <button key={id} className={pane === id ? "active" : ""} onClick={() => { setPane(id); if (id === "files" || id === "git") setLeftTab(id); }}>{label}</button>)}
    </nav>
  </main>;
}
