// 푸시 구독·설정·보낸 기록. /data/push/*.json (볼륨). 구독 주소는 비밀에 가깝다 → 로그·백업 zip 에 넣지 않는다.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { dataRoot } from "../paths";
import { sanitizePrefs, type Prefs, type RateState } from "./rules";

export type PushSub = { endpoint: string; keys: { p256dh: string; auth: string }; createdAt: string; ua: string };

const dir = () => path.join(dataRoot(), "push");

async function readJson<T>(name: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path.join(dir(), name), "utf8")) as T;
  } catch {
    return fallback;
  }
}

async function writeJson(name: string, value: unknown) {
  await mkdir(dir(), { recursive: true });
  const target = path.join(dir(), name);
  const temp = `${target}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(value, null, 1) + "\n", { encoding: "utf8", mode: 0o600 });
  await rename(temp, target);
}

let chain: Promise<unknown> = Promise.resolve();
/** 구독·상태 파일을 동시에 고치지 않도록 순서대로 실행 */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

export async function listSubs(): Promise<PushSub[]> {
  const data = await readJson<{ subs: PushSub[] }>("subscriptions.json", { subs: [] });
  return Array.isArray(data.subs) ? data.subs : [];
}

export function validSub(value: unknown): value is { endpoint: string; keys: { p256dh: string; auth: string } } {
  const v = value as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  return Boolean(
    v &&
      typeof v.endpoint === "string" &&
      v.endpoint.startsWith("https://") &&
      v.endpoint.length < 1000 &&
      typeof v.keys?.p256dh === "string" &&
      typeof v.keys?.auth === "string",
  );
}

export function addSub(sub: { endpoint: string; keys: { p256dh: string; auth: string } }, ua: string) {
  return serial(async () => {
    const subs = (await listSubs()).filter((s) => s.endpoint !== sub.endpoint);
    subs.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, createdAt: new Date().toISOString(), ua: ua.slice(0, 160) });
    await writeJson("subscriptions.json", { subs: subs.slice(-10) });
    return subs.length;
  });
}

export function removeSubs(endpoints: string[]) {
  return serial(async () => {
    const drop = new Set(endpoints);
    const subs = (await listSubs()).filter((s) => !drop.has(s.endpoint));
    await writeJson("subscriptions.json", { subs });
    return subs.length;
  });
}

export async function readPrefs(): Promise<Prefs> {
  const saved = await readJson<Partial<Prefs>>("prefs.json", {});
  return sanitizePrefs(saved);
}

export function writePrefs(input: Record<string, unknown>) {
  return serial(async () => {
    const current = await readPrefs();
    const next = sanitizePrefs(input, current);
    await writeJson("prefs.json", next);
    return next;
  });
}

const KEEP_MS = 3 * 24 * 3600 * 1000;

export async function readSent(): Promise<Record<string, number>> {
  const data = await readJson<Record<string, number>>("sent.json", {});
  const cutoff = Date.now() - KEEP_MS;
  return Object.fromEntries(Object.entries(data).filter(([, t]) => typeof t === "number" && t > cutoff));
}

export function markSent(keys: string[]) {
  return serial(async () => {
    const sent = await readSent();
    const now = Date.now();
    for (const k of keys) sent[k] = now;
    await writeJson("sent.json", sent);
  });
}

/** 미국 10년물이 마지막으로 확인됐을 때 5% 위/아래 어느 쪽이었는지(알림 중복 방지용). */
export async function readRateState(): Promise<RateState | null> {
  const data = await readJson<{ state?: string }>("rate-state.json", {});
  return data.state === "above" || data.state === "below" ? data.state : null;
}

export function writeRateState(state: RateState) {
  return serial(async () => {
    await writeJson("rate-state.json", { state, at: new Date().toISOString() });
  });
}
