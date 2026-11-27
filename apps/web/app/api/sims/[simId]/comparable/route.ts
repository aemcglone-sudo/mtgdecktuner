import { NextResponse } from "next/server";
import { comparableRuns } from "@/lib/simCompare";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ simId: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  return NextResponse.json({ runs: comparableRuns(Number((await params).simId)) });
}
