import { NextResponse } from "next/server";
import { controlTable } from "@/lib/table";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** Body: {action: "pause" | "resume" | "speed" | "stop", delayMs?}. */
export async function POST(req: Request, { params }: Ctx) {
  const body = (await req.json().catch(() => ({}))) as { action?: "pause" | "resume" | "speed" | "stop"; delayMs?: number };
  if (!body.action) return NextResponse.json({ error: "Missing action" }, { status: 400 });
  const t = controlTable(Number((await params).id), { action: body.action, delayMs: body.delayMs });
  return t ? NextResponse.json({ table: t }) : NextResponse.json({ error: "Table not found" }, { status: 404 });
}
