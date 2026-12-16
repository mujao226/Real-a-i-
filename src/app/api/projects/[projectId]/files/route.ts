import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { guardProject, readJson, clientIp, safeError } from "@/lib/api";
import { sandboxFor } from "@/lib/studio";
import { safeRelativePath, safeDirectory } from "@/lib/security/validate";
import { audit } from "@/lib/audit";

type Ctx = { params: Promise<{ projectId: string }> };
const MAX_READ_BYTES = 500_000;

/** GET ?path=<file>  -> content; GET (no path) or ?dir=<dir> -> file list. */
export async function GET(request: NextRequest, context: Ctx) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "files:read", limit: 240, windowSec: 60 });
  if (g.response) return g.response;
  const s = await sandboxFor(g.project);
  if (s.response) return s.response;
  try {
    const path = request.nextUrl.searchParams.get("path");
    if (path) {
      const clean = safeRelativePath(path);
      const content = await s.sandbox.readFile(clean);
      if (Buffer.byteLength(content) > MAX_READ_BYTES) return NextResponse.json({ error: "Файл слишком большой для редактора (лимит 500 KB)." }, { status: 413 });
      if (content.includes("\u0000")) return NextResponse.json({ error: "Бинарный файл нельзя открыть в редакторе." }, { status: 415 });
      return NextResponse.json({ path: clean, content });
    }
    const files = await s.sandbox.listFiles(safeDirectory(request.nextUrl.searchParams.get("dir") ?? "."));
    return NextResponse.json({ files: files.sort() });
  } catch (error) {
    return safeError(error, "Не удалось прочитать файл", 404);
  }
}

const putSchema = z.object({ path: z.string().min(1).max(300), content: z.string().max(500_000) });

export async function PUT(request: NextRequest, context: Ctx) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "files:write", limit: 120, windowSec: 60 });
  if (g.response) return g.response;
  const body = await readJson(request, putSchema);
  if (body.response) return body.response;
  const s = await sandboxFor(g.project);
  if (s.response) return s.response;
  try {
    const path = safeRelativePath(body.data.path);
    await s.sandbox.writeFile(path, body.data.content);
    await audit("file.write", { userId: g.user.id, projectId, ip: clientIp(request), metadata: { path } });
    return NextResponse.json({ ok: true, path });
  } catch (error) {
    return safeError(error, "Не удалось сохранить файл");
  }
}

const delSchema = z.object({ path: z.string().min(1).max(300) });

export async function DELETE(request: NextRequest, context: Ctx) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "files:write", limit: 120, windowSec: 60 });
  if (g.response) return g.response;
  const body = await readJson(request, delSchema);
  if (body.response) return body.response;
  const s = await sandboxFor(g.project);
  if (s.response) return s.response;
  try {
    const path = safeRelativePath(body.data.path);
    await s.sandbox.deleteFile(path);
    await audit("file.delete", { userId: g.user.id, projectId, ip: clientIp(request), metadata: { path } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return safeError(error, "Не удалось удалить файл");
  }
}
