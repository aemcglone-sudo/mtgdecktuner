import { NextResponse } from "next/server";
import { bracketFit } from "@/lib/bracketFit";

export const runtime = "nodejs";
export const maxDuration = 300;
type Ctx = { params: Promise<{ id: string }> };

/** The deck's labeled bracket and the bracket its cards measure as. */
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const fit = await bracketFit(Number((await params).id));
    return fit ? NextResponse.json(fit) : NextResponse.json({ error: "Deck not found" }, { status: 404 });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 502 });
  }
}
