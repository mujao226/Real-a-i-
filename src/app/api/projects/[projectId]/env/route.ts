import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { encryptSecret } from "@/lib/crypto";
import { guardProject, readJson, clientIp, safeError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { validEnvName } from "@/lib/security/validate";

const MAX_VARS = 100;
const setSchema = z.object({
  name: z.string().refine(validEnvName, "Имя: A-Z, 0-9, _; не зарезервированное"),
  value: z.string().min(1).max(8000)
});
const deleteSchema = z.object({ name: z.string().refine(validEnvName) });

type Ctx = { params: Promise<{ projectId: string }> };

/** Lists variable names only. Values are write-only and never returned. */
export async function GET(request: NextRequest, context: Ctx) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "env:read", limit: 60, windowSec: 60 });
  if (g.response) return g.response;
  const vars = await prisma.projectEnvVar.findMany({ where: { projectId }, select: { name: true, updatedAt: true }, orderBy: { name: "asc" } });
  return NextResponse.json({ variables: vars });
}

export async function PUT(request: NextRequest, context: Ctx) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "env:write", limit: 30, windowSec: 60 });
  if (g.response) return g.response;
  const body = await readJson(request, setSchema);
  if (body.response) return body.response;
  try {
    const exists = await prisma.projectEnvVar.findUnique({ where: { projectId_name: { projectId, name: body.data.name } } });
    if (!exists && await prisma.projectEnvVar.count({ where: { projectId } }) >= MAX_VARS) {
      return NextResponse.json({ error: `Лимит переменных: ${MAX_VARS}.` }, { status: 403 });
    }
    const valueEncrypted = encryptSecret(body.data.value);
    await prisma.projectEnvVar.upsert({
      where: { projectId_name: { projectId, name: body.data.name } },
      create: { projectId, name: body.data.name, valueEncrypted },
      update: { valueEncrypted }
    });
    await audit("env.set", { userId: g.user.id, projectId, ip: clientIp(request), metadata: { name: body.data.name } });
    return NextResponse.json({ ok: true, name: body.data.name });
  } catch (error) {
    return safeError(error, "Не удалось сохранить переменную", 500);
  }
}

export async function DELETE(request: NextRequest, context: Ctx) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "env:write", limit: 30, windowSec: 60 });
  if (g.response) return g.response;
  const body = await readJson(request, deleteSchema);
  if (body.response) return body.response;
  await prisma.projectEnvVar.deleteMany({ where: { projectId, name: body.data.name } });
  await audit("env.delete", { userId: g.user.id, projectId, ip: clientIp(request), metadata: { name: body.data.name } });
  return NextResponse.json({ ok: true });
}
