import { NextResponse } from "next/server";
import { listLogs } from "@/lib/tableLog";

export const runtime = "nodejs";

export const dynamic = "force-dynamic";

/** The saved game logs, newest first. */
export async function GET() {
  return NextResponse.json({ logs: listLogs() });
}
