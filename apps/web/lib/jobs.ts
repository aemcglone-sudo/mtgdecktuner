import type { DeckRow } from "./decks";
import { type Analysis, type Progress, analyze } from "./analyze";

/**
 * One analysis per deck version, shared by every request for it (dev mode renders twice; users
 * double-click) and kept afterwards for the most recent 80 versions. Late joiners get the latest progress.
 */
export interface Job {
  promise: Promise<Analysis>;
  last: Progress;
  listeners: Set<(p: Progress) => void>;
}
const g = globalThis as unknown as { __ctJobs?: Map<string, Job> };
const jobs = (g.__ctJobs ??= new Map());

export function analysisJob(deck: DeckRow): Job {
  const key = `${deck.id}:${deck.updatedAt}`;
  let job = jobs.get(key);
  if (!job) {
    const j: Job = { last: { pct: 0, stage: "Starting" }, listeners: new Set(), promise: undefined as unknown as Promise<Analysis> };
    j.promise = analyze(deck.text, deck.settings, (p) => {
      j.last = p;
      for (const l of j.listeners) l(p);
    });
    // Keep the result for later requests (bounded); drop failures so they can be retried.
    j.promise.catch(() => jobs.delete(key));
    jobs.set(key, j);
    while (jobs.size > 80) jobs.delete(jobs.keys().next().value!);
    job = j;
  }
  return job;
}

/** NDJSON response: progress lines from `run`, then one {"type":"result", ...} line. */
export function ndjsonStream(run: (progress: (p: Progress) => void) => Promise<Record<string, unknown>>): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => controller.enqueue(enc.encode(JSON.stringify(obj) + "\n"));
      try {
        send({ type: "result", ...(await run((p) => send({ type: "progress", ...p }))) });
      } catch (err) {
        send({ type: "result", error: (err as Error).message });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(body, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
}
