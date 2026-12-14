import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { guardProject, readJson, clientIp, safeError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { getUserOctokit } from "@/lib/github/client";
import { validBranch } from "@/lib/security/validate";
import { connectProjectSandbox } from "@/lib/sandbox/manager";

const schema = z.object({
  branch: z.string().max(200).refine(validBranch, "Недопустимое имя ветки").optional(),
  commitMessage: z.string().trim().min(1).max(200)
});

export async function POST(request: NextRequest, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "gh:push", limit: 10, windowSec: 600 });
  if (g.response) return g.response;
  const { user, project } = g;
  if (!project.repoOwner || !project.repoName) return NextResponse.json({ error: "Сначала привяжите GitHub-репозиторий." }, { status: 409 });
  const body = await readJson(request, schema);
  if (body.response) return body.response;
  const parsed = { data: body.data };

  try {
    const octokit = await getUserOctokit(user.id);
    const { owner, repo } = { owner: project.repoOwner, repo: project.repoName };
    const branch = parsed.data.branch || `forgeai/${project.id.slice(-8)}`;
    const sandbox = await connectProjectSandbox(projectId);
    const listed = await sandbox.listFiles(".");
    const paths = listed.filter((p) => p && !p.startsWith(".git/"));
    if (paths.length > 100) throw new Error("Push ограничен 100 файлами за один запрос.");

    const repoInfo = await octokit.repos.get({ owner, repo });
    const baseBranch = project.repoBranch || repoInfo.data.default_branch;
    const baseRef = await octokit.git.getRef({ owner, repo, ref: `heads/${baseBranch}` });
    const baseCommit = await octokit.git.getCommit({ owner, repo, commit_sha: baseRef.data.object.sha });
    const treeItems = [];

    for (const path of paths) {
      const content = await sandbox.readFile(path);
      if (content.includes("\u0000")) continue;
      const blob = await octokit.git.createBlob({ owner, repo, content, encoding: "utf-8" });
      treeItems.push({ path, mode: "100644" as const, type: "blob" as const, sha: blob.data.sha });
    }

    const tree = await octokit.git.createTree({
      owner, repo, base_tree: baseCommit.data.tree.sha, tree: treeItems
    });
    const commit = await octokit.git.createCommit({
      owner, repo, message: parsed.data.commitMessage, tree: tree.data.sha, parents: [baseCommit.data.sha]
    });

    let refExists = true;
    try { await octokit.git.getRef({ owner, repo, ref: `heads/${branch}` }); }
    catch { refExists = false; }

    if (refExists) {
      await octokit.git.updateRef({ owner, repo, ref: `heads/${branch}`, sha: commit.data.sha, force: false });
    } else {
      await octokit.git.createRef({ owner, repo, ref: `refs/heads/${branch}`, sha: commit.data.sha });
    }

    await audit("github.push", { userId: user.id, projectId, ip: clientIp(request), metadata: { branch, files: treeItems.length } });
    return NextResponse.json({
      branch, commit: commit.data.sha,
      url: `https://github.com/${owner}/${repo}/tree/${encodeURIComponent(branch)}`
    });
  } catch (error) {
    return safeError(error, "Не удалось отправить изменения в GitHub");
  }
}
