import { NextResponse } from "next/server";
import { isAuthed } from "../auth";
import { InputError } from "./store";

export function fail(message: string, status = 400) {
  return NextResponse.json({ ok: false, message }, { status });
}

export function done(payload: Record<string, unknown> = {}, status = 200) {
  return NextResponse.json({ ok: true, ...payload }, { status, headers: { "cache-control": "no-store" } });
}

/** Returns an error response if the caller is not the logged-in admin (or a mutation is not JSON). */
export async function guardApi(request: Request): Promise<NextResponse | null> {
  if (!(await isAuthed())) return fail("로그인이 필요합니다.", 401);
  if (["POST", "PATCH", "PUT"].includes(request.method)) {
    // A cross-site form cannot send application/json without a preflight, so this blocks CSRF.
    // DELETE is not a simple method, so browsers preflight it too.
    if (!(request.headers.get("content-type") || "").includes("application/json")) {
      return fail("JSON 요청만 받습니다.", 415);
    }
  }
  return null;
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new InputError("요청 내용을 읽지 못했습니다.");
}

export function num(value: unknown, label: string, opts: { min?: number; positive?: boolean; optional?: boolean } = {}) {
  if (value === undefined || value === null || value === "") {
    if (opts.optional) return null;
    throw new InputError(`${label}을(를) 입력해 주세요.`);
  }
  const parsed = typeof value === "number" ? value : Number(String(value).replace(/,/g, "").trim());
  if (!Number.isFinite(parsed)) throw new InputError(`${label}은(는) 숫자여야 합니다.`);
  if (opts.positive && parsed <= 0) throw new InputError(`${label}은(는) 0보다 커야 합니다.`);
  if (opts.min !== undefined && parsed < opts.min) throw new InputError(`${label}이(가) 너무 작습니다.`);
  return parsed;
}

export function text(value: unknown, max = 500) {
  return String(value ?? "").trim().slice(0, max);
}

export function currencyOf(value: unknown): "KRW" | "USD" | null {
  return value === "KRW" || value === "USD" ? value : null;
}

export async function handle(fn: () => Promise<NextResponse>) {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof InputError) return fail(error.message, 400);
    console.error("portfolio api error", error);
    return fail("서버에서 처리하지 못했습니다.", 500);
  }
}
