import { NextResponse } from "next/server";
import { cancelSim } from "@/lib/forge";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ simId: string }> };

export async function POST(_req: Request, { params }: Ctx) {
  return NextResponse.json({ sim: cancelSim(Number((await params).simId)) ?? null });
}
