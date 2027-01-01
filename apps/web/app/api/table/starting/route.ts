import { NextResponse } from "next/server";
import { startingStage } from "@/lib/table";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** ?token=…: the step a game being set up is on (for the Play page's "Setting up the table" hint). */
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  return NextResponse.json({ step: startingStage(token) ?? null });
}
