import { NextResponse } from "next/server";
import { listSims } from "@/lib/forge";
import { getDb } from "@/lib/db";
import { getSeries } from "@/lib/series";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Whether simulations are in progress, for the auto-update script: it must not restart the app
 * (which kills running games) while a run or a store night is playing. Runs and nights left
 * "running" by a crash are marked interrupted on read, so they never block updates forever.
 */
export async function GET() {
  const runs = listSims(undefined, 50, { goldfish: "include" }).filter((s) => s.status === "running").length;
  const ids = getDb().prepare("SELECT id FROM sim_series ORDER BY id DESC LIMIT 20").all() as Array<{ id: number }>;
  const nights = ids.filter((r) => getSeries(r.id)?.status === "running").length;
  return NextResponse.json({ busy: runs + nights > 0, runs, nights });
}
