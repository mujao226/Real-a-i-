import { Octokit } from "@octokit/rest";
import { prisma } from "@/lib/prisma";
import { decryptToken, encryptToken } from "@/lib/crypto";
import { parseGitHubRepoUrl } from "@/lib/security/validate";

export async function getUserOctokit(userId: string) {
  const account = await prisma.account.findFirst({
    where: { userId, provider: "github" },
    select: { id: true, access_token: true }
  });
  if (!account?.access_token) throw new Error("GitHub не подключён. Войдите через GitHub или переподключите аккаунт.");
  const token = decryptToken(account.access_token);
  if (!token) throw new Error("GitHub не подключён. Войдите через GitHub или переподключите аккаунт.");
  // Lazily migrate legacy plaintext tokens.
  if (!account.access_token.startsWith("enc:v1:")) {
    await prisma.account.update({ where: { id: account.id }, data: { access_token: encryptToken(token) } });
  }
  return new Octokit({ auth: token, request: { timeout: 20_000 } });
}

export const parseGitHubRepo = parseGitHubRepoUrl;
