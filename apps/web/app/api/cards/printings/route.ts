import { NextResponse } from "next/server";
import { listPrintings } from "@/lib/proxies";

export const runtime = "nodejs";

/** Every paper printing of a card (newest first), with an image per face. Query: name. */
export async function GET(req: Request) {
  const name = new URL(req.url).searchParams.get("name")?.trim();
  if (!name) return NextResponse.json({ error: "name is required" }, { status: 400 });
  try {
    return NextResponse.json({ printings: await listPrintings(name) });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 502 });
  }
}
