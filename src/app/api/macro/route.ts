import { NextResponse } from "next/server";
import { readMacro } from "@/lib/macro/data";

export const dynamic = "force-dynamic";

/** 미국 주요 지표 발표 일정·컨센서스·실제치·반응(공개 시장 정보). */
export async function GET() {
  const data = await readMacro();
  return NextResponse.json({ ok: true, serverMs: Date.now(), data }, { headers: { "cache-control": "no-store" } });
}
