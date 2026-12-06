import { NextResponse } from "next/server";
import { denyUnlessAdmin, noStore } from "@/lib/push/api";
import { addSub, validSub } from "@/lib/push/store";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const denied = await denyUnlessAdmin();
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as { subscription?: unknown } | null;
  if (!body || !validSub(body.subscription)) {
    return NextResponse.json({ ok: false, message: "구독 정보가 올바르지 않습니다." }, { status: 400, headers: noStore });
  }
  const count = await addSub(body.subscription, request.headers.get("user-agent") || "");
  return NextResponse.json({ ok: true, deviceCount: count }, { headers: noStore });
}
