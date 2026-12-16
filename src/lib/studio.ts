import { NextResponse } from "next/server";
import { connectProjectSandbox } from "@/lib/sandbox/manager";
import type { SandboxAdapter } from "@/lib/sandbox/types";
import { safeRelativePath, shellQuote } from "@/lib/security/validate";

/** Connects to the project's sandbox, or returns a 409 response when none is running. */
export async function sandboxFor(project: { id: string; sandbox?: { status: string } | null }): Promise<{ sandbox: SandboxAdapter; response: null } | { sandbox: null; response: NextResponse }> {
  if (project.sandbox?.status !== "running") {
    return { sandbox: null, response: NextResponse.json({ error: "Sandbox не запущен. Запустите его в Studio." }, { status: 409 }) };
  }
  try {
    return { sandbox: await connectProjectSandbox(project.id), response: null };
  } catch {
    return { sandbox: null, response: NextResponse.json({ error: "Sandbox недоступен или истёк. Запустите его заново." }, { status: 409 }) };
  }
}

export const IGNORED_IN_GIT = ["node_modules/", ".next/", "dist/", "build/", ".forgeai-dev.log", ".env", ".env.*"];

export type GitFile = { path: string; index: string; worktree: string; status: "added" | "modified" | "deleted" | "untracked" | "renamed" | "conflict" };

/** Parses `git status --porcelain=v1 -z --no-renames` output. */
export function parseGitStatus(raw: string): GitFile[] {
  const out: GitFile[] = [];
  for (const entry of raw.split("\0")) {
    if (entry.length < 4) continue;
    const index = entry[0], worktree = entry[1], path = entry.slice(3);
    if (path === ".forgeai-dev.log") continue;
    let status: GitFile["status"] = "modified";
    if (index === "U" || worktree === "U" || (index === "A" && worktree === "A") || (index === "D" && worktree === "D")) status = "conflict";
    else if (index === "?" ) status = "untracked";
    else if (index === "A") status = "added";
    else if (index === "D" || worktree === "D") status = "deleted";
    else if (index === "R") status = "renamed";
    out.push({ path, index, worktree, status });
  }
  return out;
}

export async function gitRepoExists(sandbox: SandboxAdapter) {
  const r = await sandbox.run("git rev-parse --is-inside-work-tree 2>/dev/null");
  return r.exitCode === 0 && r.stdout.trim() === "true";
}

export function gitPath(p: string) {
  return shellQuote(safeRelativePath(p));
}
