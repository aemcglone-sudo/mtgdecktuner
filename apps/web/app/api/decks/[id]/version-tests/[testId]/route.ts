import { NextResponse } from "next/server";
import { cancelVersionTest } from "@/lib/abtest";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string; testId: string }> };

/** Stop a running version test (its games so far are dropped). */
export async function DELETE(_req: Request, { params }: Ctx) {
  const { testId } = await params;
  const t = cancelVersionTest(Number(testId));
  return t ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
