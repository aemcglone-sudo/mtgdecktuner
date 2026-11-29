import { fillPool } from "@/lib/randomTable";
import { ndjsonStream } from "@/lib/jobs";

export const runtime = "nodejs";
export const maxDuration = 900;
type Ctx = { params: Promise<{ id: string }> };

/** Import popular opponents at this deck's bracket into the Gauntlet. Body: {count?}. Streams progress (NDJSON). */
export async function POST(req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const body = (await req.json().catch(() => ({}))) as { count?: number };
  const count = Math.max(1, Math.min(30, Number(body.count ?? 12)));
  return ndjsonStream(async (progress) => ({ ...(await fillPool(id, count, progress)) }));
}
