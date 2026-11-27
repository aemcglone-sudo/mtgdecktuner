import { NextResponse } from "next/server";
import { restoreVersion } from "@/lib/versions";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** Restore a version (the current state is saved as a version first). */
export async function POST(req: Request, { params }: Ctx) {
  const body = (await req.json()) as { versionId: number };
  try {
    return NextResponse.json(restoreVersion(Number((await params).id), body.versionId));
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
