import { NextResponse } from "next/server";
import { denyUnlessAdmin, noStore } from "@/lib/push/api";
import { removeSubs } from "@/lib/push/store";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const denied = await denyUnlessAdmin();
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as { endpoint?: unknown } | null;
  if (!body || typeof body.endpoint !== "string") {
    return NextResponse.json({ ok: false, message: "구독 주소가 없습니다." }, { status: 400, headers: noStore });
  }
  const count = await removeSubs([body.endpoint]);
  return NextResponse.json({ ok: true, deviceCount: count }, { headers: noStore });
}
