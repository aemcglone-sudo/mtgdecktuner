import { readLog } from "@/lib/tableLog";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ name: string }> };

/** One game log, as a download. */
export async function GET(_req: Request, { params }: Ctx) {
  const name = (await params).name;
  const text = readLog(name);
  if (text === undefined) return new Response("No such log.", { status: 404 });
  return new Response(text, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` } });
}
