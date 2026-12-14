import { prisma } from "@/lib/prisma";
import { encryptSecret, decryptSecret } from "@/lib/crypto";
import { E2BSandboxAdapter } from "./e2b-adapter";
import type { SandboxAdapter } from "./types";

/**
 * Provider seam for hybrid deployments.
 * Add a DockerAdapter implementing SandboxAdapter and route by project region/plan.
 * Never run untrusted project code in the Next.js/API process or on the host network.
 */
export async function createProjectSandbox(projectId: string): Promise<SandboxAdapter> {
  const provider = process.env.SANDBOX_PROVIDER || "e2b";
  if (provider !== "e2b") {
    throw new Error(`Sandbox provider "${provider}" is not implemented in this starter. Add a hardened adapter.`);
  }
  const adapter = await E2BSandboxAdapter.create();
  await prisma.sandboxSession.upsert({
    where: { projectId },
    create: {
      projectId, provider, externalId: adapter.id,
      trafficTokenEncrypted: adapter.trafficToken ? encryptSecret(adapter.trafficToken) : null,
      status: "running",
      expiresAt: new Date(Date.now() + Number(process.env.SANDBOX_TTL_SECONDS || 3600) * 1000)
    },
    update: {
      provider, externalId: adapter.id,
      trafficTokenEncrypted: adapter.trafficToken ? encryptSecret(adapter.trafficToken) : null,
      status: "running",
      expiresAt: new Date(Date.now() + Number(process.env.SANDBOX_TTL_SECONDS || 3600) * 1000)
    }
  });
  return adapter;
}

export async function connectProjectSandbox(projectId: string): Promise<SandboxAdapter> {
  const record = await prisma.sandboxSession.findUnique({ where: { projectId } });
  if (!record) throw new Error("Sandbox ещё не создан.");
  if (record.provider !== "e2b") throw new Error(`Provider ${record.provider} не поддерживается этим адаптером.`);
  return E2BSandboxAdapter.connect(record.externalId, await loadProjectEnv(projectId));
}

/** Decrypts the project's environment variables; they are injected per command, never written to disk or logs. */
export async function loadProjectEnv(projectId: string): Promise<Record<string, string>> {
  const rows = await prisma.projectEnvVar.findMany({ where: { projectId } });
  return Object.fromEntries(rows.map((r) => [r.name, decryptSecret(r.valueEncrypted)]));
}
