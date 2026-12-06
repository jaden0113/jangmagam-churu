// 삼각 환율 실시간 조회(서버 전용): 네이버 금융 → computeFxCross. 45초 캐시, 동시 요청은 하나로 합친다.
import { readFileSync } from "node:fs";
import path from "node:path";
import { repoRoot } from "../paths";
import { parseFxLive, parseFxRows, type FxLive, type FxRow } from "./naver";
import { computeFxCross, parseWorldRows } from "./fx-cross";
import type { FxCross } from "../insights/format";

const HEADERS = { "user-agent": "Mozilla/5.0 (compatible; magam-brief)", accept: "application/json" };
const TTL_MS = 45_000;
const BASE = "https://api.stock.naver.com/marketindex";

let seedCache: FxRow[] | null = null;
export function loadSeed(): FxRow[] {
  if (seedCache) return seedCache;
  try {
    const body = JSON.parse(readFileSync(path.join(repoRoot(), "pipeline", "data", "fx_jpykrw_hana.json"), "utf8")) as { rows?: [string, number][] };
    seedCache = (body.rows ?? []).map(([day, close]) => ({ day, close })).sort((a, b) => (a.day < b.day ? -1 : 1));
  } catch {
    seedCache = [];
  }
  return seedCache;
}

async function getJson(url: string): Promise<unknown> {
  const response = await fetch(url, { headers: HEADERS, cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`${response.status}`);
  return response.json();
}

const seoulToday = (now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

async function hana(code: string): Promise<{ rows: FxRow[]; live: FxLive | null } | null> {
  try {
    const [rows, live] = await Promise.all([
      getJson(`${BASE}/exchange/${code}/prices?page=1&pageSize=60`).then(parseFxRows),
      getJson(`${BASE}/exchange/${code}`).then(parseFxLive).catch(() => null),
    ]);
    return rows.length >= 2 ? { rows, live } : null;
  } catch {
    return null;
  }
}

let cache: { at: number; value: FxCross | null } | null = null;
let inflight: Promise<FxCross | null> | null = null;

export async function loadFxCross(now = new Date()): Promise<FxCross | null> {
  if (cache && now.getTime() - cache.at < TTL_MS) return cache.value;
  if (inflight) return inflight;
  inflight = (async () => {
    const [usdkrw, jpykrw, usdjpy] = await Promise.all([
      hana("FX_USDKRW"),
      hana("FX_JPYKRW"),
      getJson(`${BASE}/exchangeWorld/USDJPY/prices?page=1&pageSize=20`).then(parseWorldRows).catch(() => null),
    ]);
    const value = usdkrw || jpykrw || usdjpy ? computeFxCross({ usdkrw, jpykrw, usdjpy }, loadSeed(), seoulToday(now)) : null;
    const out = value && value.available ? value : null;
    if (out) cache = { at: now.getTime(), value: out };
    return out;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}
