import { NextResponse } from "next/server";
import { launchForge } from "@/lib/forgePlay";

export const runtime = "nodejs";

/** Open Forge's desktop window. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { ui?: string };
  const r = launchForge(body.ui === "classic" ? "classic" : "modern");
  return NextResponse.json(r, { status: r.ok ? 200 : 400 });
}
