import { NextResponse } from "next/server";
import { denyUnlessAdmin, noStore } from "@/lib/push/api";
import { pushConfigured, sendNotice } from "@/lib/push/send";

export const dynamic = "force-dynamic";

/** 설정 화면의 '테스트 알림' — 등록된 기기로 한 건 보낸다. */
export async function POST() {
  const denied = await denyUnlessAdmin();
  if (denied) return denied;
  if (!pushConfigured()) return NextResponse.json({ ok: false, message: "서버에 푸시 키가 설정되지 않았습니다." }, { status: 503, headers: noStore });
  const result = await sendNotice({ title: "장마감 츄르 테스트 알림", body: "알림이 정상으로 오고 있어요.", url: "/me/settings", tag: "test" });
  return NextResponse.json({ ok: result.sent > 0, ...result, message: result.sent > 0 ? "보냈어요." : "받을 기기가 없어요. 먼저 알림을 켜 주세요." }, { headers: noStore });
}
