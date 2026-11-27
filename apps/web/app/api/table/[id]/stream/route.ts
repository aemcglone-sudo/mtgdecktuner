import { subscribeTable } from "@/lib/table";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** Server-sent events: "info" (table status) and "state" (the whole table after each game event). */
export async function GET(req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const enc = new TextEncoder();
  let unsubscribe: (() => void) | undefined;
  let ping: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream({
    start(controller) {
      const send = (event: string, data: unknown) => controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      unsubscribe = subscribeTable(id, send);
      if (!unsubscribe) {
        send("info", { status: "failed", message: "This table no longer exists (the app restarted or the game was closed)." });
        controller.close();
        return;
      }
      ping = setInterval(() => controller.enqueue(enc.encode(": ping\n\n")), 15000);
      req.signal.addEventListener("abort", () => {
        unsubscribe?.();
        if (ping) clearInterval(ping);
        try {
          controller.close();
        } catch {}
      });
    },
    cancel() {
      unsubscribe?.();
      if (ping) clearInterval(ping);
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" } });
}
