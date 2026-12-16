import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { guard, readJson, clientIp, safeError } from "@/lib/api";
import { audit } from "@/lib/audit";

const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().max(2000).optional()
});
const MAX_PROJECTS = Number(process.env.MAX_PROJECTS_PER_USER || 50);

export async function GET(request: NextRequest) {
  const { user, response } = await guard(request, { bucket: "projects:read", limit: 120, windowSec: 60 });
  if (response) return response;
  const projects = await prisma.project.findMany({
    where: { userId: user!.id },
    orderBy: { updatedAt: "desc" },
    select: { id: true, name: true, description: true, status: true, repoUrl: true, updatedAt: true, sandbox: { select: { status: true, previewPort: true } } }
  });
  return NextResponse.json({ projects });
}

export async function POST(request: NextRequest) {
  const { user, response } = await guard(request, { bucket: "projects:write", limit: 20, windowSec: 60 });
  if (response) return response;
  const body = await readJson(request, createSchema);
  if (body.response) return body.response;
  try {
    if (await prisma.project.count({ where: { userId: user!.id } }) >= MAX_PROJECTS) {
      return NextResponse.json({ error: `Достигнут лимит проектов (${MAX_PROJECTS}).` }, { status: 403 });
    }
    const project = await prisma.project.create({ data: { ...body.data, userId: user!.id } });
    await audit("project.create", { userId: user!.id, projectId: project.id, ip: clientIp(request) });
    return NextResponse.json({ project }, { status: 201 });
  } catch (error) {
    return safeError(error, "Не удалось создать проект", 500);
  }
}
