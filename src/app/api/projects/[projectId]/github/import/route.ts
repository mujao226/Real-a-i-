import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { guardProject, readJson, clientIp, safeError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { getUserOctokit, parseGitHubRepo } from "@/lib/github/client";
import { connectProjectSandbox } from "@/lib/sandbox/manager";
import { prisma } from "@/lib/prisma";
import { safeRelativePath, validBranch } from "@/lib/security/validate";

const schema = z.object({ repositoryUrl: z.string().url().max(300), branch: z.string().max(200).refine(validBranch, "Недопустимое имя ветки").optional() });

export async function POST(request: NextRequest, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "gh:import", limit: 5, windowSec: 600 });
  if (g.response) return g.response;
  const { user, project } = g;
  const body = await readJson(request, schema);
  if (body.response) return body.response;
  const parsed = { data: body.data };

  try {
    const { owner, repo } = parseGitHubRepo(parsed.data.repositoryUrl);
    const octokit = await getUserOctokit(user.id);
    const repository = await octokit.repos.get({ owner, repo });
    const branch = parsed.data.branch || repository.data.default_branch;
    const branchRef = await octokit.git.getRef({ owner, repo, ref: `heads/${branch}` });
    const tree = await octokit.git.getTree({ owner, repo, tree_sha: branchRef.data.object.sha, recursive: "true" });
    const sandbox = await connectProjectSandbox(projectId);
    const files = tree.data.tree.filter((item) => item.type === "blob" && item.path && !item.path.startsWith(".git/"));
    if (files.length > 500) throw new Error("Импорт ограничен 500 файлами за один запрос.");

    let imported = 0;
    for (const item of files) {
      if (!item.path) continue;
      let target: string;
      try { target = safeRelativePath(item.path); } catch { continue; }
      if ((item.size || 0) > 400_000) continue;
      const content = await octokit.repos.getContent({ owner, repo, path: item.path, ref: branch });
      if (Array.isArray(content.data) || content.data.type !== "file" || !content.data.content) continue;
      const decoded = Buffer.from(content.data.content, "base64").toString("utf8");
      if (decoded.includes("\u0000")) continue;
      await sandbox.writeFile(target, decoded);
      imported++;
    }

    await prisma.project.update({
      where: { id: projectId },
      data: { repoOwner: owner, repoName: repo, repoBranch: branch, repoUrl: repository.data.html_url }
    });
    await audit("github.import", { userId: user.id, projectId, ip: clientIp(request), metadata: { repo: repository.data.full_name, branch, imported } });
    return NextResponse.json({ imported, repository: repository.data.full_name, branch });
  } catch (error) {
    return safeError(error, "Не удалось импортировать репозиторий");
  }
}
