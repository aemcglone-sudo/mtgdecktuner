import { NextResponse } from "next/server";
import { listVersionTests, resumeVersionTests, startVersionTest, versionTestReport } from "@/lib/abtest";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ id: string }> };

/** This deck's recent "Which version is better?" tests, each with its report. */
export async function GET(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  resumeVersionTests();
  return NextResponse.json({ tests: listVersionTests(id).map((t) => versionTestReport(t.id)) });
}

/** Body: {a: versionId | "current", b: versionId | "current", tables?: number}. */
export async function POST(req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const body = (await req.json().catch(() => ({}))) as { a?: number | "current"; b?: number | "current"; tables?: number };
  if (body.a === undefined || body.b === undefined) return NextResponse.json({ error: "Pick two versions." }, { status: 400 });
  try {
    const t = await startVersionTest(id, body.a, body.b, body.tables ?? 10);
    return NextResponse.json({ test: versionTestReport(t.id) });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
