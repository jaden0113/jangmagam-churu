import { NextResponse } from "next/server";
import { readInsights } from "@/lib/insights/data";

export const dynamic = "force-dynamic";

/** 인사이트(200일선·반도체 동행·수급·장중 되돌림·금리·유가 동조). 공개 시장 정보만 담는다. */
export async function GET() {
  const data = await readInsights();
  return NextResponse.json({ ok: true, serverMs: Date.now(), data }, { headers: { "cache-control": "no-store" } });
}
