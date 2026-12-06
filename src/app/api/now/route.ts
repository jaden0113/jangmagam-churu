import { NextResponse } from "next/server";
import { loadNow } from "@/lib/market/now";

export const dynamic = "force-dynamic";

/** 현재 탭 데이터. 시세는 공개 정보, 보유·관심 종목 정보는 로그인했을 때만 포함됩니다. */
export async function GET() {
  try {
    const payload = await loadNow();
    return NextResponse.json(payload, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("now api error", error);
    return NextResponse.json({ ok: false, message: "현재 시세를 불러오지 못했습니다." }, { status: 500 });
  }
}
