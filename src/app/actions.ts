"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  authConfigured,
  checkPassword,
  clearLoginFailures,
  clearSessionCookie,
  isAuthed,
  loginBlocked,
  recordLoginFailure,
  setSessionCookie,
} from "@/lib/auth";
import { readBrief, writeMeta } from "@/lib/briefs";
import { isNaverBlogUrl } from "@/lib/naver";
import { isDate } from "@/lib/paths";
import { runPipeline } from "@/lib/pipeline";

export type ActionState = { ok: boolean; message: string };

async function clientIp() {
  const headerList = await headers();
  return headerList.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

function refresh(date?: string) {
  revalidatePath("/");
  revalidatePath("/archive");
  revalidatePath("/admin");
  if (date) {
    revalidatePath(`/brief/${date}`);
    revalidatePath(`/admin/brief/${date}`);
  }
}

async function guard(): Promise<ActionState | null> {
  if (!(await isAuthed())) return { ok: false, message: "로그인이 필요합니다." };
  return null;
}

export async function loginAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  if (!authConfigured()) {
    return { ok: false, message: "ADMIN_PASSWORD와 ADMIN_SESSION_SECRET을 먼저 설정해 주세요." };
  }
  const ip = await clientIp();
  if (loginBlocked(ip)) {
    return { ok: false, message: "시도가 너무 많습니다. 15분 뒤에 다시 로그인해 주세요." };
  }
  const password = String(formData.get("password") || "");
  if (!checkPassword(password)) {
    recordLoginFailure(ip);
    return { ok: false, message: "비밀번호가 맞지 않습니다." };
  }
  clearLoginFailures(ip);
  await setSessionCookie();
  const next = String(formData.get("next") || "");
  // Only allow in-app destinations so the login form cannot be used as an open redirect.
  redirect(/^\/(me|admin)(\/[A-Za-z0-9_\-/]*)?$/.test(next) ? next : "/admin");
}

export async function logoutAction() {
  await clearSessionCookie();
  redirect("/admin/login");
}

export async function saveBriefAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const denied = await guard();
  if (denied) return denied;
  const date = String(formData.get("date") || "");
  const title = String(formData.get("title") || "").trim().slice(0, 180);
  const body = String(formData.get("body") || "").slice(0, 100_000);
  if (!isDate(date)) return { ok: false, message: "날짜가 올바르지 않습니다." };
  const brief = await readBrief(date);
  if (!brief) return { ok: false, message: "브리프가 없습니다." };
  if (!title || !body.trim()) return { ok: false, message: "제목과 본문을 비울 수 없습니다." };
  const same = title === brief.generatedTitle && body.trim() === brief.generatedBody.trim();
  await writeMeta(date, {
    ...brief.meta,
    editedTitle: same ? null : title,
    editedBody: same ? null : body,
    updatedAt: new Date().toISOString(),
  });
  refresh(date);
  return { ok: true, message: same ? "생성본과 같아 수정본을 지웠습니다." : "제목과 본문을 저장했습니다." };
}

export async function resetBriefTextAction(date: string): Promise<ActionState> {
  const denied = await guard();
  if (denied) return denied;
  if (!isDate(date)) return { ok: false, message: "날짜가 올바르지 않습니다." };
  const brief = await readBrief(date);
  if (!brief) return { ok: false, message: "브리프가 없습니다." };
  await writeMeta(date, {
    ...brief.meta,
    editedTitle: null,
    editedBody: null,
    updatedAt: new Date().toISOString(),
  });
  refresh(date);
  return { ok: true, message: "생성본 제목과 본문으로 되돌렸습니다." };
}

export async function regenerateAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const denied = await guard();
  if (denied) return denied;
  const date = String(formData.get("date") || "");
  if (!isDate(date)) return { ok: false, message: "날짜는 YYYY-MM-DD 형식이어야 합니다." };
  const result = await runPipeline(date);
  if (result.date) refresh(result.date);
  else refresh(date);
  const detail = result.stderr ? `\n${result.stderr.split("\n").slice(-8).join("\n")}` : "";
  return {
    ok: result.ok,
    message: result.ok
      ? `${result.date} 시세와 차트를 다시 만들었습니다. 직접 고친 제목·본문은 그대로입니다.`
      : `${result.message}${detail}`,
  };
}

export async function markPostedAction(_state: ActionState, formData: FormData): Promise<ActionState> {
  const denied = await guard();
  if (denied) return denied;
  const date = String(formData.get("date") || "");
  const url = String(formData.get("url") || "").trim();
  if (!isDate(date)) return { ok: false, message: "날짜가 올바르지 않습니다." };
  const brief = await readBrief(date);
  if (!brief) return { ok: false, message: "브리프가 없습니다." };
  if (!isNaverBlogUrl(url)) {
    return { ok: false, message: "https://blog.naver.com 또는 https://m.blog.naver.com 글 주소만 저장합니다." };
  }
  await writeMeta(date, {
    ...brief.meta,
    naverUrl: url,
    postedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  refresh(date);
  return { ok: true, message: "네이버 글 주소를 저장하고 게시됨으로 표시했습니다." };
}

export async function clearPostedAction(date: string): Promise<ActionState> {
  const denied = await guard();
  if (denied) return denied;
  if (!isDate(date)) return { ok: false, message: "날짜가 올바르지 않습니다." };
  const brief = await readBrief(date);
  if (!brief) return { ok: false, message: "브리프가 없습니다." };
  await writeMeta(date, {
    ...brief.meta,
    naverUrl: null,
    postedAt: null,
    updatedAt: new Date().toISOString(),
  });
  refresh(date);
  return { ok: true, message: "게시 표시를 지웠습니다." };
}
