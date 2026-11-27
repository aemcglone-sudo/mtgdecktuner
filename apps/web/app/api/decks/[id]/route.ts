import { NextResponse } from "next/server";
import { BRACKET_PRESETS } from "@commander-tuner/core";
import { getDb } from "@/lib/db";
import { type StoredSettings, deleteDeck, getDeck, nameProblem, updateDeck } from "@/lib/decks";
import type { Progress } from "@/lib/analyze";
import { analysisJob } from "@/lib/jobs";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

const presets = () => BRACKET_PRESETS.map((p) => ({ id: p.id, name: p.name, description: p.description }));

async function respond(id: number, stream: boolean) {
  const deck = getDeck(getDb(), id);
  if (!deck) return NextResponse.json({ error: "Deck not found" }, { status: 404 });
  const job = analysisJob(deck);

  if (!stream) {
    try {
      return NextResponse.json({ deck, analysis: await job.promise, presets: presets() });
    } catch (err) {
      return NextResponse.json({ deck, error: `Analysis failed: ${(err as Error).message}` }, { status: 502 });
    }
  }

  // NDJSON stream: {"type":"progress",...} lines, then one {"type":"result",...} line.
  const enc = new TextEncoder();
  const body = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => controller.enqueue(enc.encode(JSON.stringify(obj) + "\n"));
      const onProgress = (p: Progress) => send({ type: "progress", ...p });
      onProgress(job.last);
      job.listeners.add(onProgress);
      try {
        send({ type: "result", deck, analysis: await job.promise, presets: presets() });
      } catch (err) {
        send({ type: "result", deck, error: `Analysis failed: ${(err as Error).message}` });
      } finally {
        job.listeners.delete(onProgress);
        controller.close();
      }
    },
  });
  return new Response(body, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
}

const wantsStream = (req: Request) => new URL(req.url).searchParams.get("stream") === "1";

export async function GET(req: Request, { params }: Ctx) {
  return respond(Number((await params).id), wantsStream(req));
}

/** Update name, list text or settings (commanders, rules, role overrides, bracket, land target). */
export async function PATCH(req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const body = (await req.json()) as { name?: string; text?: string; settings?: Partial<StoredSettings> };
  if (body.name !== undefined) {
    const problem = nameProblem(getDb(), body.name, id);
    if (problem) return NextResponse.json({ error: problem, field: "name" }, { status: 409 });
  }
  if (!updateDeck(getDb(), id, body)) return NextResponse.json({ error: "Deck not found" }, { status: 404 });
  return respond(id, wantsStream(req));
}

export async function DELETE(_req: Request, { params }: Ctx) {
  deleteDeck(getDb(), Number((await params).id));
  return new NextResponse(null, { status: 204 });
}
