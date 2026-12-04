import { NextResponse } from "next/server";
import { type AutoTestConfig, currentJob, deckStatus, getConfig, readLog, runNow, setConfig, startAutoTest, stopNow, why } from "@/lib/autotest";
import { getDb } from "@/lib/db";
import { getDeck } from "@/lib/decks";
import { getTune, tuningDeckIds } from "@/lib/autotune";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Automatic testing: settings, what it's doing and why, each flagged deck's testing, and the log. */
export async function GET() {
  startAutoTest();
  const cfg = getConfig();
  const ids = (getDb().prepare("SELECT deck_id FROM deck_autotest ORDER BY created_at").all() as Array<{ deck_id: number }>).map((r) => r.deck_id);
  return NextResponse.json({
    config: cfg,
    status: await why(cfg),
    job: currentJob() ?? null,
    decks: ids.map((id) => deckStatus(id, cfg)).filter(Boolean),
    log: readLog(),
    tuning: tuningDeckIds().map((id) => {
      const t = getTune(id)!;
      const kept = t.rounds.filter((r) => r.kept);
      return {
        deckId: id,
        name: getDeck(getDb(), id)?.name ?? `deck #${id}`,
        phase: t.phase,
        message: t.message,
        round: t.round,
        target: t.target,
        start: t.rounds[0]?.before,
        now: kept.length ? kept.at(-1)!.after : t.rounds[0]?.before,
      };
    }),
  });
}

/** {action: "run-now" | "stop"} or {action: "config", ...settings}. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { action?: string } & Partial<AutoTestConfig>;
  if (body.action === "run-now") runNow();
  else if (body.action === "stop") stopNow();
  else if (body.action === "config") setConfig(body);
  else return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  return NextResponse.json({ ok: true, config: getConfig(), status: await why() });
}
