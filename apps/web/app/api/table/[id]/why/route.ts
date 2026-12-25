import { NextResponse } from "next/server";
import { ClaudeSetupError } from "@/lib/claude";
import { askCoachWhy } from "@/lib/coachAi";
import { getTable } from "@/lib/table";

export const runtime = "nodejs";
export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };

/** Body {coachSays, prompt?, question?, log?, plan?, model?}: Claude explains the Coach's advice for the table's current state. */
export async function POST(req: Request, { params }: Ctx) {
  const t = getTable(Number((await params).id));
  if (!t?.state || t.you == null) return NextResponse.json({ error: "No game you're playing at this table" }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as { coachSays?: string; prompt?: string; question?: string; log?: string[]; plan?: string; model?: string };
  try {
    const r = await askCoachWhy({ state: t.state, you: t.you, coachSays: String(b.coachSays ?? "").slice(0, 4000), prompt: b.prompt?.slice(0, 500), question: b.question?.slice(0, 500), log: (b.log ?? []).slice(-60).map((l) => String(l).slice(0, 300)), plan: b.plan?.slice(0, 3000), modelId: b.model });
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: e instanceof ClaudeSetupError ? 400 : 500 });
  }
}
