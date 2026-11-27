import { NextResponse } from "next/server";
import { chooseForgeDir, forgeStatus } from "@/lib/forge";

export const runtime = "nodejs";

/** Which Forge install is in use, and the installs found on this computer. */
export function GET() {
  return NextResponse.json(forgeStatus({ scan: true }));
}

/** Choose the Forge folder to use. Body: {dir: string | null}. */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { dir?: string | null };
  try {
    return NextResponse.json(chooseForgeDir(body.dir ? String(body.dir) : null));
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
