import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { guardProject, readJson, clientIp, safeError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { getUserOctokit } from "@/lib/github/client";
import { validBranch } from "@/lib/security/validate";

const schema = z.object({
  head: z.string().max(200).refine(validBranch, "Недопустимое имя ветки"),
  title: z.string().min(1).max(200),
  body: z.string().max(10000).optional()
});

export async function POST(request: NextRequest, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "gh:pr", limit: 10, windowSec: 600 });
  if (g.response) return g.response;
  const { user, project } = g;
  if (!project.repoOwner || !project.repoName) return NextResponse.json({ error: "Репозиторий не привязан." }, { status: 409 });
  const body = await readJson(request, schema);
  if (body.response) return body.response;
  const parsed = { data: body.data };
  try {
    const octokit = await getUserOctokit(user.id);
    const pr = await octokit.pulls.create({
      owner: project.repoOwner, repo: project.repoName,
      head: parsed.data.head, base: project.repoBranch || "main",
      title: parsed.data.title, body: parsed.data.body
    });
    await audit("github.pr", { userId: user.id, projectId, ip: clientIp(request), metadata: { number: pr.data.number } });
    return NextResponse.json({ number: pr.data.number, url: pr.data.html_url }, { status: 201 });
  } catch (error) {
    return safeError(error, "Не удалось создать Pull Request");
  }
}
