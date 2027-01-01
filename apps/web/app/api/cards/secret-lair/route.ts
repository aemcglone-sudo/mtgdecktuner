import { NextResponse } from "next/server";
import { secretLairArt } from "@/lib/secretLair";

export const runtime = "nodejs";

/** Secret Lair pictures for the cards named. Body: {names: string[]}. Answer: {images: {name: urls}}. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { names?: unknown } | null;
  const names = Array.isArray(body?.names) ? body!.names.filter((n): n is string => typeof n === "string") : [];
  return NextResponse.json({ images: await secretLairArt(names) });
}
