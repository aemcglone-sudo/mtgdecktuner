import { NextResponse } from "next/server";
import { runBenchmark, setBenchmark } from "@/lib/progress";

export const runtime = "nodejs";
export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };

/** {action: "setup", opponents?: number[], games?} sets the table (random near the deck's power if none given); {action: "run", games?} plays it. */
export async function POST(req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const body = (await req.json().catch(() => ({}))) as { action?: string; opponents?: number[]; games?: number };
  const games = body.games ? Math.max(4, Math.min(100, Math.round(Number(body.games)))) : undefined;
  try {
    if (body.action === "setup") return NextResponse.json({ benchmark: await setBenchmark(id, body.opponents?.map(Number), games) });
    return NextResponse.json({ sim: await runBenchmark(id, games) });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
