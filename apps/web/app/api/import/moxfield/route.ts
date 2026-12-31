import { NextResponse } from "next/server";
import { fetchMoxfield, MoxfieldError } from "@/lib/moxfield";

export const runtime = "nodejs";

/** A public Moxfield deck from its share link (see fetchMoxfield). */
export async function GET(req: Request) {
  try {
    const deck = await fetchMoxfield(new URL(req.url).searchParams.get("url") ?? "");
    return NextResponse.json({ deck });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: err instanceof MoxfieldError ? err.status : 502 });
  }
}
