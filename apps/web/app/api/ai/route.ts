import { NextResponse } from "next/server";
import { publicAiConfig } from "@/lib/aiConfig";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Which AI provider and models are set up (never the key or the address). */
export async function GET() {
  return NextResponse.json(publicAiConfig());
}
