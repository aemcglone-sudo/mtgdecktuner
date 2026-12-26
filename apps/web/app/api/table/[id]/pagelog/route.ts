import { NextResponse } from "next/server";
import { logFromPage } from "@/lib/table";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** The table page's own trouble (moments it froze, script errors), for the game's log. Body: {events: [...]}. */
export async function POST(req: Request, { params }: Ctx) {
  const body = (await req.json().catch(() => null)) as { events?: unknown } | null;
  const events = Array.isArray(body?.events) ? (body!.events as Array<{ kind: string; ms?: number; message?: string; ago?: number }>) : [];
  return NextResponse.json({ ok: logFromPage(Number((await params).id), events) });
}
