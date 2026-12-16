import { NextResponse } from "next/server";
import { guard, safeError } from "@/lib/api";
import { getUserOctokit } from "@/lib/github/client";

export async function GET(request: Request) {
  const { user, response } = await guard(request, { bucket: "gh:repos", limit: 30, windowSec: 60 });
  if (response) return response;
  try {
    const octokit = await getUserOctokit(user!.id);
    const result = await octokit.repos.listForAuthenticatedUser({ per_page: 100, sort: "updated", visibility: "all" });
    return NextResponse.json({ repositories: result.data.map((r) => ({
      id: r.id, fullName: r.full_name, private: r.private, defaultBranch: r.default_branch, htmlUrl: r.html_url
    })) });
  } catch (error) {
    return safeError(error, "Ошибка GitHub");
  }
}
