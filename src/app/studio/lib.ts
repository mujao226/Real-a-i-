export type Project = { id: string; name: string; description: string | null; status: string; repoUrl: string | null; updatedAt: string; sandbox?: { status: string; previewPort: number } | null };
export type Step = { id: string; seq: number; type: string; name?: string | null; input?: Record<string, unknown> | null; output?: string | null; ok?: boolean | null; durationMs?: number | null };
export type PlanTask = { id: string; title: string; status: string };
export type RunInfo = { status: string; plan?: PlanTask[] | null; inputTokens: number; outputTokens: number; costUsd?: number | null; rounds: number; toolCalls: number; stopReason?: string | null };
export type Message = { id: string; role: string; content: string; createdAt: string };
export type Diagnostic = { file?: string; line?: number; column?: number; code?: string; message: string };
export type GitFile = { path: string; index: string; worktree: string; status: "added" | "modified" | "deleted" | "untracked" | "renamed" | "conflict" };
export type GitCommit = { hash: string; author: string; date: string; subject: string };
export type GitState = { initialized: boolean; branch: string | null; files: GitFile[]; commits?: GitCommit[] };
export type Tab = { path: string; content: string; saved: string; loading: boolean; error?: string };

/** JSON fetch helper: throws an Error carrying the server's message. */
export async function api<T = Record<string, unknown>>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const response = await fetch(path, { cache: "no-store", ...rest, headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...rest.headers }, body: json !== undefined ? JSON.stringify(json) : rest.body });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : data.error?.message || `Ошибка ${response.status}`);
  return data as T;
}

export type TreeNode = { name: string; path: string; dir: boolean; children: TreeNode[] };

export function buildTree(paths: string[]): TreeNode[] {
  const root: TreeNode = { name: "", path: "", dir: true, children: [] };
  for (const full of paths) {
    let node = root;
    const parts = full.split("/");
    parts.forEach((part, i) => {
      const path = parts.slice(0, i + 1).join("/");
      const isDir = i < parts.length - 1;
      let child = node.children.find((c) => c.name === part && c.dir === isDir);
      if (!child) { child = { name: part, path, dir: isDir, children: [] }; node.children.push(child); }
      node = child;
    });
  }
  const sort = (n: TreeNode) => { n.children.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)); n.children.forEach(sort); };
  sort(root);
  return root.children;
}
