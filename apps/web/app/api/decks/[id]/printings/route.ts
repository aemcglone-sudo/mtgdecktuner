import { NextResponse } from "next/server";
import { type Printing, setPrinting } from "@/lib/proxies";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** Pick the printing a card prints with in this deck's proxies. Body: {name, printing} (printing null clears it). */
export async function PUT(req: Request, { params }: Ctx) {
  const body = (await req.json()) as { name?: string; printing?: Printing | null };
  if (!body.name) return NextResponse.json({ error: "name is required" }, { status: 400 });
  const p = body.printing;
  if (p && !(typeof p.id === "string" && Array.isArray(p.faces) && p.faces.every((u) => typeof u === "string" && u.startsWith("https://cards.scryfall.io/")))) {
    return NextResponse.json({ error: "Invalid printing" }, { status: 400 });
  }
  setPrinting(Number((await params).id), body.name, p ?? null);
  return NextResponse.json({ ok: true });
}
