import { NextResponse } from "next/server";
import { denyUnlessAdmin, noStore } from "@/lib/push/api";
import { pushConfigured, vapidPublicKey } from "@/lib/push/send";
import { listSubs, readPrefs } from "@/lib/push/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const denied = await denyUnlessAdmin();
  if (denied) return denied;
  const subs = await listSubs();
  return NextResponse.json(
    { ok: true, configured: pushConfigured(), publicKey: vapidPublicKey(), deviceCount: subs.length, prefs: await readPrefs() },
    { headers: noStore },
  );
}
