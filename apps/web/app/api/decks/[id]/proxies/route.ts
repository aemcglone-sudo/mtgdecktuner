import { NextResponse } from "next/server";
import { buildProxyPdf, proxyList } from "@/lib/proxies";

export const runtime = "nodejs";
export const maxDuration = 600;
type Ctx = { params: Promise<{ id: string }> };

/**
 * Proxy sheets as a PDF. Query: layout=8|9, paper=letter|a4, basics=1|0, art=classic|app, faces=both|front.
 * With list=1, returns the cards as they'll print (JSON) instead.
 */
export async function GET(req: Request, { params }: Ctx) {
  const q = new URL(req.url).searchParams;
  const id = Number((await params).id);
  const art = q.get("art") === "app" ? "app" : "classic";
  try {
    if (q.get("list") === "1") return NextResponse.json(await proxyList(id, art));
    const r = await buildProxyPdf(id, {
      layout: q.get("layout") === "9" ? 9 : 8,
      paper: q.get("paper") === "a4" ? "a4" : "letter",
      basics: q.get("basics") !== "0",
      art,
      faces: q.get("faces") === "front" ? "front" : "both",
    });
    const file = `${r.deckName.replace(/[^\w\- &]+/g, "").trim() || "deck"} proxies.pdf`;
    return new Response(Buffer.from(r.pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${file}"; filename*=UTF-8''${encodeURIComponent(file)}`,
        "X-Cards": String(r.cards),
        "X-Pages": String(r.pages),
        "X-Missing": encodeURIComponent(r.missing.join("|")),
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
