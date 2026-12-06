import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { siteUrl } from "./paths";

export const SESSION_COOKIE = "mb_session";
const MAX_AGE_MS = 1000 * 60 * 60 * 24 * 14;

const failures = new Map<string, { count: number; reset: number }>();

export function authConfigured() {
  return Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_SESSION_SECRET);
}

export function checkPassword(input: string) {
  const expected = process.env.ADMIN_PASSWORD || "";
  if (!expected) return false;
  const left = createHmac("sha256", "magam-password").update(input).digest();
  const right = createHmac("sha256", "magam-password").update(expected).digest();
  return timingSafeEqual(left, right);
}

export function loginBlocked(ip: string) {
  const row = failures.get(ip);
  if (!row || row.reset < Date.now()) return false;
  return row.count >= 8;
}

export function recordLoginFailure(ip: string) {
  const now = Date.now();
  const row = failures.get(ip);
  if (!row || row.reset < now) {
    failures.set(ip, { count: 1, reset: now + 15 * 60 * 1000 });
    return;
  }
  row.count += 1;
}

export function clearLoginFailures(ip: string) {
  failures.delete(ip);
}

function sessionSecret() {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret) throw new Error("ADMIN_SESSION_SECRET이 없습니다.");
  return secret;
}

export function signSession(now = Date.now()) {
  const exp = now + MAX_AGE_MS;
  const body = `v1.${exp}`;
  const sig = createHmac("sha256", sessionSecret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function sessionValid(token: string | undefined | null) {
  if (!token || !process.env.ADMIN_SESSION_SECRET) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const expected = createHmac("sha256", process.env.ADMIN_SESSION_SECRET)
    .update(`v1.${parts[1]}`)
    .digest("base64url");
  const left = Buffer.from(parts[2]);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function cookieSecure() {
  return siteUrl().startsWith("https://");
}

export async function isAuthed() {
  const jar = await cookies();
  return sessionValid(jar.get(SESSION_COOKIE)?.value);
}

export async function setSessionCookie() {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, signSession(), {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(),
    path: "/",
    maxAge: MAX_AGE_MS / 1000,
  });
}

export async function clearSessionCookie() {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(),
    path: "/",
    maxAge: 0,
  });
}
