import { NextResponse } from "next/server";
import { sendLog } from "@/lib/sendLog";
import { tableLogName } from "@/lib/table";

export const runtime = "nodejs";

/** Send a game's log to the private log repository for Claude. Body: {name} or {table}, and an optional {note}. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { name?: unknown; table?: unknown; note?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name : body?.table != null ? tableLogName(Number(body.table)) : undefined;
  if (!name) return NextResponse.json({ ok: false, message: "This game has no log." }, { status: 404 });
  const res = await sendLog(name, typeof body?.note === "string" ? body.note : undefined);
  return NextResponse.json(res, { status: res.ok ? 200 : 400 });
}
