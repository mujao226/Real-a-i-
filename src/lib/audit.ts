import { prisma } from "@/lib/prisma";
import { redactSecrets } from "@/lib/security/validate";

export type AuditAction =
  | "project.create" | "sandbox.create" | "agent.run" | "env.set" | "env.delete"
  | "file.write" | "file.delete" | "terminal.exec" | "task.run" | "git.init" | "git.commit" | "git.discard" | "github.import" | "github.push" | "github.pr" | "deploy.request" | "auth.denied" | "rate_limit.hit";

export async function audit(action: AuditAction, ctx: { userId?: string | null; projectId?: string | null; ip?: string | null; metadata?: Record<string, unknown> }) {
  try {
    const metadata = ctx.metadata ? JSON.parse(redactSecrets(JSON.stringify(ctx.metadata))) : undefined;
    await prisma.auditLog.create({ data: { action, userId: ctx.userId ?? null, projectId: ctx.projectId ?? null, ip: ctx.ip ?? null, metadata } });
  } catch (error) {
    console.error("[audit] write failed", action, redactSecrets(error instanceof Error ? error.message : String(error)));
  }
}
