import { NextResponse } from "next/server";
import { forgeStatus } from "@/lib/forge";

export const runtime = "nodejs";

export function GET() {
  return NextResponse.json(forgeStatus());
}
