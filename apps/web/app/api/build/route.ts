import { NextResponse } from "next/server";
import { ndjsonStream } from "@/lib/jobs";
import { type BuildRequest, runBuild } from "@/lib/build";

export const runtime = "nodejs";
export const maxDuration = 900;

/** Build a deck from a commander. Streams progress (NDJSON), then {"type":"result","deckId":N}. */
export async function POST(req: Request) {
  const body = (await req.json()) as Partial<BuildRequest>;
  const commanders = (body.commanders ?? []).map((c) => c.trim()).filter(Boolean);
  if (!commanders.length) return NextResponse.json({ error: "Choose a commander first." }, { status: 400 });
  const maxPrice = body.maxPrice !== undefined && body.maxPrice !== null && Number(body.maxPrice) > 0 ? Number(body.maxPrice) : undefined;
  return ndjsonStream(async (progress) =>
    runBuild(
      {
        commanders,
        bracketId: body.bracketId,
        theme: body.theme || undefined,
        themeLabel: body.themeLabel,
        plan: body.plan,
        maxPrice,
        model: body.model ?? null,
        splashMax: body.splashMax === undefined ? undefined : Math.max(0, Math.min(4, Number(body.splashMax))),
      },
      progress,
    ),
  );
}
