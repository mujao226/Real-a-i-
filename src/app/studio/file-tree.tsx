"use client";
import { useState } from "react";
import { buildTree, type TreeNode } from "./lib";

type Props = { files: string[]; activePath: string | null; dirty: Set<string>; onOpen: (path: string) => void; onCreate: (path: string) => void; onDelete: (path: string) => void; onRefresh: () => void; disabled: boolean };

export default function FileTree({ files, activePath, dirty, onOpen, onCreate, onDelete, onRefresh, disabled }: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [newPath, setNewPath] = useState("");
  const tree = buildTree(files);

  function toggle(path: string) { setCollapsed((old) => { const next = new Set(old); if (next.has(path)) next.delete(path); else next.add(path); return next; }); }
  function submit(e: React.FormEvent) { e.preventDefault(); const p = newPath.trim().replace(/^\/+/, ""); if (!p) return; onCreate(p); setNewPath(""); setCreating(false); }

  const render = (nodes: TreeNode[], depth: number): React.ReactNode => nodes.map((n) => n.dir ? (
    <div key={n.path}>
      <div className="st-tree-row" style={{ paddingLeft: 8 + depth * 14 }} onClick={() => toggle(n.path)}><span>{collapsed.has(n.path) ? "▸" : "▾"}</span><span>{n.name}</span></div>
      {!collapsed.has(n.path) && render(n.children, depth + 1)}
    </div>
  ) : (
    <div key={n.path} className={`st-tree-row${activePath === n.path ? " active" : ""}`} style={{ paddingLeft: 22 + depth * 14 }} onClick={() => onOpen(n.path)} title={n.path}>
      <span>{n.name}</span>{dirty.has(n.path) && <span className="st-warn">●</span>}
      <button className="st-icon del" aria-label={`Удалить ${n.path}`} onClick={(e) => { e.stopPropagation(); if (confirm(`Удалить ${n.path}?`)) onDelete(n.path); }}>✕</button>
    </div>
  ));

  return <>
    <div className="st-title"><span className="grow">Файлы</span>
      <button className="st-icon" title="Новый файл" aria-label="Новый файл" disabled={disabled} onClick={() => setCreating((v) => !v)}>＋</button>
      <button className="st-icon" title="Обновить" aria-label="Обновить список файлов" disabled={disabled} onClick={onRefresh}>⟳</button>
    </div>
    {creating && <form onSubmit={submit} style={{ padding: 8 }}><input autoFocus className="st-input" placeholder="src/components/Button.tsx" value={newPath} onChange={(e) => setNewPath(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setCreating(false)} /></form>}
    <div className="st-scroll" style={{ paddingBottom: 12 }}>
      {disabled ? <div className="st-empty">Запустите Sandbox, чтобы увидеть файлы проекта.</div>
        : !files.length ? <div className="st-empty">Файлов пока нет. Попросите агента создать приложение или добавьте файл вручную.</div>
        : render(tree, 0)}
    </div>
  </>;
}
