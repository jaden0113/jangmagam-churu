import { NextResponse } from "next/server";
import { denyUnlessAdmin, noStore } from "@/lib/push/api";
import { writePrefs } from "@/lib/push/store";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const denied = await denyUnlessAdmin();
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as { prefs?: Record<string, unknown> } | null;
  if (!body?.prefs || typeof body.prefs !== "object") {
    return NextResponse.json({ ok: false, message: "설정 값이 없습니다." }, { status: 400, headers: noStore });
  }
  const prefs = await writePrefs(body.prefs as Record<string, unknown>);
  return NextResponse.json({ ok: true, prefs }, { headers: noStore });
}
