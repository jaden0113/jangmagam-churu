import { NextResponse } from "next/server";
import { isAuthed } from "../auth";

export const noStore = { "cache-control": "no-store" };

/** 푸시 설정은 관리자(로그인한 본인)만. 아니면 401 응답을 돌려준다. */
export async function denyUnlessAdmin() {
  if (await isAuthed()) return null;
  return NextResponse.json({ ok: false, message: "로그인이 필요합니다." }, { status: 401, headers: noStore });
}
