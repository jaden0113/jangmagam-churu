import { NextResponse } from "next/server";
import { readInsights } from "@/lib/insights/data";
import { loadFxCross } from "@/lib/market/fx-cross-load";

export const dynamic = "force-dynamic";

/** 삼각 환율 실시간(45초 캐시). 네이버를 못 받으면 마지막 인사이트 스냅샷을 source:"snapshot" 으로 돌려준다. 공개 시장 정보만 담는다. */
export async function GET() {
  const live = await loadFxCross().catch(() => null);
  if (live) return NextResponse.json({ ok: true, serverMs: Date.now(), source: "live", fx: live }, { headers: { "cache-control": "no-store" } });
  const snap = await readInsights().catch(() => null);
  return NextResponse.json({ ok: true, serverMs: Date.now(), source: "snapshot", snapshotAt: snap?.generatedAt ?? null, fx: snap?.fxCross ?? null }, { headers: { "cache-control": "no-store" } });
}
