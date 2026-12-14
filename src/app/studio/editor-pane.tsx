"use client";
import dynamic from "next/dynamic";
import { loader } from "@monaco-editor/react";
import { useEffect, useRef } from "react";
import type { Diagnostic, Tab } from "./lib";

// Monaco is self-hosted (public/monaco, copied by scripts/copy-monaco.mjs): no CDN, works under a strict CSP.
loader.config({ paths: { vs: "/monaco/vs" } });
const Monaco = dynamic(() => import("@monaco-editor/react").then((m) => m.default), { ssr: false, loading: () => <div className="st-empty">Загружаю редактор…</div> });

type Props = { tabs: Tab[]; activePath: string | null; diagnostics: Diagnostic[]; goto: { path: string; line: number; n: number } | null; onSelect: (p: string) => void; onClose: (p: string) => void; onChange: (p: string, v: string) => void; onSave: (p: string) => void };

type MonacoApi = typeof import("monaco-editor");
type Editor = import("monaco-editor").editor.IStandaloneCodeEditor;

export default function EditorPane({ tabs, activePath, diagnostics, goto, onSelect, onClose, onChange, onSave }: Props) {
  const tab = tabs.find((t) => t.path === activePath) ?? null;
  const editorRef = useRef<Editor | null>(null);
  const monacoRef = useRef<MonacoApi | null>(null);
  const saveRef = useRef(onSave);
  const activeRef = useRef(activePath);
  useEffect(() => { saveRef.current = onSave; activeRef.current = activePath; });

  useEffect(() => {
    const editor = editorRef.current, monaco = monacoRef.current;
    const model = editor?.getModel();
    if (!editor || !monaco || !model || !tab) return;
    const markers = diagnostics.filter((d) => d.file && d.line && (tab.path === d.file || tab.path.endsWith(`/${d.file}`) || d.file.endsWith(`/${tab.path}`)))
      .map((d) => ({ severity: monaco.MarkerSeverity.Error, message: `${d.code ? `${d.code}: ` : ""}${d.message}`, startLineNumber: d.line!, startColumn: d.column || 1, endLineNumber: d.line!, endColumn: (d.column || 1) + 1 }));
    monaco.editor.setModelMarkers(model, "forgeai", markers);
  }, [diagnostics, tab]);

  useEffect(() => {
    if (goto && goto.path === activePath && editorRef.current) { editorRef.current.revealLineInCenter(goto.line); editorRef.current.setPosition({ lineNumber: goto.line, column: 1 }); editorRef.current.focus(); }
  }, [goto, activePath, tab?.loading]);

  return <div className="st-pane st-editor-area" style={{ flex: 1 }}>
    <div className="st-tabs" role="tablist">
      {tabs.map((t) => <button key={t.path} role="tab" aria-selected={t.path === activePath} className={`st-tab${t.path === activePath ? " active" : ""}`} onClick={() => onSelect(t.path)} title={t.path}>
        <span>{t.path.split("/").pop()}</span>{t.content !== t.saved && <span className="dot" title="Не сохранено" />}
        <span className="x" role="button" aria-label={`Закрыть ${t.path}`} onClick={(e) => { e.stopPropagation(); if (t.content === t.saved || confirm(`Закрыть ${t.path} без сохранения?`)) onClose(t.path); }}>✕</span>
      </button>)}
      <span style={{ flex: 1 }} />
      {tab && <button className="st-btn" style={{ margin: 4 }} disabled={tab.loading || tab.content === tab.saved} onClick={() => onSave(tab.path)}>Сохранить</button>}
    </div>
    <div style={{ flex: 1, minHeight: 0 }}>
      {!tab ? <div className="st-empty">Откройте файл в дереве слева. Ctrl+S сохраняет.</div>
        : tab.error ? <div className="st-empty st-err">{tab.error}</div>
        : tab.loading ? <div className="st-empty">Открываю {tab.path}…</div>
        : <Monaco path={tab.path} value={tab.content} theme="vs-dark" onChange={(v) => onChange(tab.path, v ?? "")}
            options={{ minimap: { enabled: false }, fontSize: 13, automaticLayout: true, scrollBeyondLastLine: false, tabSize: 2, wordWrap: "on", padding: { top: 8 } }}
            onMount={(editor, monaco) => {
              editorRef.current = editor; monacoRef.current = monaco as unknown as MonacoApi;
              editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => { if (activeRef.current) saveRef.current(activeRef.current); });
            }} />}
    </div>
  </div>;
}
