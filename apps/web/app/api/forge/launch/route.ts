import { NextResponse } from "next/server";
import { launchForge } from "@/lib/forgePlay";

export const runtime = "nodejs";

/** Open Forge's desktop window. */
export async function POST() {
  const r = launchForge();
  return NextResponse.json(r, { status: r.ok ? 200 : 400 });
}
