import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { guardProject } from "@/lib/api";

export async function GET(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await context.params;
  const g = await guardProject(request, projectId, { bucket: "messages", limit: 120, windowSec: 60 });
  if (g.response) return g.response;
  const messages = await prisma.agentMessage.findMany({
    where: { projectId }, orderBy: { createdAt: "asc" }, take: 100
  });
  return NextResponse.json({ messages });
}
