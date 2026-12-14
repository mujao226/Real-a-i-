import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { guardProject, readJson, clientIp, safeError } from "@/lib/api";
import { sandboxFor, gitRepoExists, parseGitStatus, gitPath, IGNORED_IN_GIT } from "@/lib/studio";
import { audit } from "@/lib/audit";
import { redactSecrets, shellQuote } from "@/lib/security/validate";

type Ctx = { params: Promise<{ projectId: string }> };
const GIT = "git -c core.fsmonitor=false -c core.hooksPath=/dev/null -c user.name='ForgeAI' -c user.email='bot@forgeai.local'";

/** GET: status. GET ?diff=<path>: unified diff of one file against HEAD (or the whole file when untracked). */
export async function GET(request: NextRequest, context: Ctx) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "git:read", limit: 240, windowSec: 60 });
  if (g.response) return g.response;
  const s = await sandboxFor(g.project);
  if (s.response) return s.response;
  try {
    if (!(await gitRepoExists(s.sandbox))) return NextResponse.json({ initialized: false, files: [], branch: null });
    const diffPath = request.nextUrl.searchParams.get("diff");
    if (diffPath) {
      const p = gitPath(diffPath);
      const tracked = await s.sandbox.run(`${GIT} ls-files --error-unmatch -- ${p} 2>/dev/null`);
      const hasHead = (await s.sandbox.run(`${GIT} rev-parse --verify HEAD 2>/dev/null`)).exitCode === 0;
      const cmd = tracked.exitCode === 0 && hasHead ? `${GIT} diff HEAD --no-color --no-ext-diff -- ${p}` : `${GIT} diff --no-color --no-ext-diff --no-index -- /dev/null ${p}`;
      const r = await s.sandbox.run(cmd);
      return NextResponse.json({ path: diffPath, diff: redactSecrets(r.stdout).slice(0, 200_000) });
    }
    const [status, branch, log] = await Promise.all([
      s.sandbox.run(`${GIT} status --porcelain=v1 -z --no-renames`),
      s.sandbox.run(`${GIT} symbolic-ref --short HEAD 2>/dev/null`),
      s.sandbox.run(`${GIT} log -n 20 --format=%H%x1f%an%x1f%aI%x1f%s 2>/dev/null`)
    ]);
    const commits = log.stdout.split("\n").filter(Boolean).map((line) => { const [hash, author, date, subject] = line.split("\u001f"); return { hash, author, date, subject }; });
    return NextResponse.json({ initialized: true, branch: branch.stdout.trim() || null, files: parseGitStatus(status.stdout), commits });
  } catch (error) {
    return safeError(error, "Не удалось получить состояние Git");
  }
}

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("init") }),
  z.object({ action: z.literal("commit"), message: z.string().trim().min(1).max(500), paths: z.array(z.string().max(300)).max(500).optional() }),
  z.object({ action: z.literal("discard"), path: z.string().min(1).max(300) })
]);

export async function POST(request: NextRequest, context: Ctx) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "git:write", limit: 30, windowSec: 60 });
  if (g.response) return g.response;
  const body = await readJson(request, schema);
  if (body.response) return body.response;
  const s = await sandboxFor(g.project);
  if (s.response) return s.response;
  const sb = s.sandbox;
  try {
    const a = body.data;
    if (a.action === "init") {
      if (await gitRepoExists(sb)) return NextResponse.json({ ok: true, alreadyInitialized: true });
      await sb.run(`${GIT} init -b main`);
      const hasIgnore = (await sb.run("test -f .gitignore")).exitCode === 0;
      if (!hasIgnore) await sb.writeFile(".gitignore", `${IGNORED_IN_GIT.join("\n")}\n`);
      const add = await sb.run(`${GIT} add -A`);
      const commit = await sb.run(`${GIT} commit -m 'Initial commit' --allow-empty`);
      await audit("git.init", { userId: g.user.id, projectId, ip: clientIp(request) });
      return NextResponse.json({ ok: add.exitCode === 0 && commit.exitCode === 0 });
    }
    if (!(await gitRepoExists(sb))) return NextResponse.json({ error: "Git не инициализирован." }, { status: 409 });
    if (a.action === "commit") {
      const add = a.paths?.length ? `${GIT} add -A -- ${a.paths.map(gitPath).join(" ")}` : `${GIT} add -A`;
      const staged = await sb.run(`${add} && ${GIT} diff --cached --quiet; echo $?`);
      if (staged.stdout.trim().endsWith("0")) return NextResponse.json({ error: "Нет изменений для коммита." }, { status: 409 });
      const r = await sb.run(`${GIT} commit -m ${shellQuote(a.message)}`);
      if (r.exitCode !== 0) return NextResponse.json({ error: "Коммит не удался.", details: redactSecrets(`${r.stdout}\n${r.stderr}`).slice(0, 1000) }, { status: 422 });
      const head = await sb.run(`${GIT} rev-parse HEAD`);
      await audit("git.commit", { userId: g.user.id, projectId, ip: clientIp(request), metadata: { hash: head.stdout.trim() } });
      return NextResponse.json({ ok: true, hash: head.stdout.trim() });
    }
    // discard: restore a tracked file to HEAD, or remove an untracked one
    const p = gitPath(a.path);
    const tracked = await sb.run(`${GIT} ls-files --error-unmatch -- ${p} 2>/dev/null`);
    const r = tracked.exitCode === 0 ? await sb.run(`${GIT} checkout HEAD -- ${p}`) : await sb.run(`${GIT} clean -f -- ${p}`);
    await audit("git.discard", { userId: g.user.id, projectId, ip: clientIp(request), metadata: { path: a.path } });
    return NextResponse.json({ ok: r.exitCode === 0 });
  } catch (error) {
    return safeError(error, "Операция Git не удалась");
  }
}
