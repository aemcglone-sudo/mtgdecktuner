import { NextResponse } from "next/server";
import { buildProxyPdf } from "@/lib/proxies";

export const runtime = "nodejs";
export const maxDuration = 600;
type Ctx = { params: Promise<{ id: string }> };

/** Proxy sheets as a PDF. Query: layout=8|9, paper=letter|a4, basics=1|0, art=classic|app. */
export async function GET(req: Request, { params }: Ctx) {
  const q = new URL(req.url).searchParams;
  try {
    const r = await buildProxyPdf(Number((await params).id), {
      layout: q.get("layout") === "9" ? 9 : 8,
      paper: q.get("paper") === "a4" ? "a4" : "letter",
      basics: q.get("basics") !== "0",
      art: q.get("art") === "app" ? "app" : "classic",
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
