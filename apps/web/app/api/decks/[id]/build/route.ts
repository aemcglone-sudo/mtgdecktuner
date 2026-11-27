import { NextResponse } from "next/server";
import { buildNotes } from "@/lib/build";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** Notes from the build that created this deck (why each card is in it), if it was built here. */
export async function GET(_req: Request, { params }: Ctx) {
  return NextResponse.json({ build: buildNotes(Number((await params).id)) ?? null });
}
