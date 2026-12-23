import { NextResponse } from "next/server";
import { TESTER_ACTIONS, type TableAction, actOnTable } from "@/lib/table";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** Your move in a game you play: {kind: "card"|"player", id} | {kind: "ok"|"cancel"|"concede"} | {kind: "mana", color} | {kind: "answer", id, value}. */
export async function POST(req: Request, { params }: Ctx) {
  const a = (await req.json().catch(() => null)) as TableAction | null;
  if (!a || !["card", "player", "ok", "cancel", "undo", "endturn", "concede", "callwin", "mana", "answer", "stops", ...TESTER_ACTIONS].includes(a.kind)) return NextResponse.json({ error: "Bad action" }, { status: 400 });
  return actOnTable(Number((await params).id), a) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "This game isn't waiting for you (it ended or the app restarted)." }, { status: 409 });
}
