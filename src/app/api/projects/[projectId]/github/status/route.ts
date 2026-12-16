import { NextResponse } from "next/server";
import { guardProject, safeError } from "@/lib/api";
import { getUserOctokit } from "@/lib/github/client";

export async function GET(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "gh:status", limit: 60, windowSec: 60 });
  if (g.response) return g.response;
  const { user, project } = g;
  if (!project.repoOwner || !project.repoName) return NextResponse.json({ connected: false });
  try {
    const octokit = await getUserOctokit(user.id);
    const repo = await octokit.repos.get({ owner: project.repoOwner, repo: project.repoName });
    return NextResponse.json({ connected: true, fullName: repo.data.full_name, defaultBranch: repo.data.default_branch, url: repo.data.html_url });
  } catch (error) {
    return safeError(error, "Ошибка GitHub");
  }
}
