// 삼각 환율(원/달러 · 원/100엔 · 달러/엔) 계산: 파이썬 pipeline/fxcross.py 와 같은 규칙의 순수 함수(네트워크·파일 없음).
// 화면이 90초마다 이 계산을 서버에서 다시 받아, 10~60분 주기 인사이트 스냅샷의 지연을 없앤다.
import { mergeFxLive, type FxLive, type FxRow } from "./naver.ts";
import type { FxCross, FxLeg, LowSince } from "../insights/format.ts";

const r = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const pct = (a: number, b: number) => (b ? (a / b - 1) * 100 : null);

/**
 * 마지막 종가 대비 5거래일 전 종가의 변화율(%). 봉이 6개보다 적으면 null.
 * 원/달러 타일·매크로 표·삼각 카드가 이 함수 하나만 쓴다.
 */
export function changePct5(closes: readonly number[]): number | null {
  if (closes.length < 6) return null;
  const v = pct(closes[closes.length - 1], closes[closes.length - 6]);
  return v === null ? null : r(v);
}
const DAY_MS = 86_400_000;
const years = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / (365.25 * DAY_MS);

/** KST HH:MM */
export const kstHm = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));

/**
 * day 의 value 가 '언제 이후 최저'인지. day 이전에 value 이하였던 가장 최근 날짜 = 마지막으로 이 값 이하였던 날을 찾는다.
 * 그 날짜가 min_years 이상 전이면 {since}, 자료 안에 더 낮은 날이 없으면 {lowestInData}(역대가 아니라 '자료 시작 이후'), 1년 안에 더 낮은 날이 있으면 null.
 * history 는 호출할 때마다 현재 값·날짜로 다시 계산한다(캐시하지 않는다).
 */
export function lowSince(history: FxRow[], day: string, value: number, minYears = 1): LowSince {
  const prior = history.filter((h) => h.day < day);
  if (!prior.length) return null;
  const lower = prior.filter((h) => h.close <= value + 1e-9);
  if (!lower.length) return { lowestInData: true, dataFrom: prior[0].day, years: r(years(prior[0].day, day), 1) };
  const hit = lower[lower.length - 1];
  const y = years(hit.day, day);
  if (y < minYears) return null;
  return { lowestInData: false, since: hit.day, sinceClose: hit.close, years: r(y, 1), dataFrom: prior[0].day };
}

export function mergeHistory(seed: FxRow[], recent: FxRow[]): FxRow[] {
  const m = new Map<string, number>();
  for (const x of seed) m.set(x.day, x.close);
  for (const x of recent) m.set(x.day, x.close);
  return [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([day, close]) => ({ day, close }));
}

/** 하나은행 고시 한 가지(원/달러 또는 원/100엔). 목록 + 현재 고시를 영업일 기준으로 합친다(mergeFxLive). */
export function hanaLeg(rowsIn: FxRow[], live: FxLive | null, today: string): { leg: FxLeg | null; bars: FxRow[] } {
  const rows = rowsIn.filter((x) => x.day <= today);
  if (rows.length < 2) return { leg: null, bars: rows };
  const m = mergeFxLive(rows, live && live.day <= today ? live : null);
  const bars = m.rows;
  const last = bars[bars.length - 1];
  const d1 = m.live ? (m.ratio ?? pct(m.price, m.prevClose)) : pct(last.close, bars[bars.length - 2].close);
  const prev = m.live ? m.prevClose : bars[bars.length - 2].close;
  return {
    bars,
    leg: {
      asOf: last.day,
      value: last.close,
      prev: r(prev, 4),
      change: r(last.close - prev, 4),
      d1: d1 === null ? null : r(d1),
      d5: changePct5(bars.map((b) => b.close)),
      final: m.live ? false : last.day < today,
      round: m.round,
      noticeAt: m.live && m.at ? kstHm(m.at) : null,
      noticeIso: m.live ? m.at : null,
    },
  };
}

export type WorldRow = FxRow & { open: number | null; high: number | null; low: number | null };

export function parseWorldRows(rows: unknown): WorldRow[] {
  if (!Array.isArray(rows)) return [];
  const n = (t: unknown) => {
    const v = Number(String(t ?? "").replaceAll(",", ""));
    return Number.isFinite(v) && v > 0 ? v : null;
  };
  const out: WorldRow[] = [];
  for (const x of rows as Record<string, unknown>[]) {
    const day = String(x.localTradedAt ?? "").slice(0, 10);
    const close = n(x.closePrice);
    if (/^\d{4}-\d{2}-\d{2}$/.test(day) && close !== null) out.push({ day, close, open: n(x.openPrice), high: n(x.highPrice), low: n(x.lowPrice) });
  }
  return out.sort((a, b) => (a.day < b.day ? -1 : 1));
}

/** 달러/엔(레피니티브 일별 종가, 한국 날짜). 한국 날짜가 바뀐 뒤(오늘 이전 행)만 확정으로 쓴다. */
export function worldLeg(rows: WorldRow[], today: string): FxLeg | null {
  const done = rows.filter((x) => x.day < today);
  if (done.length < 2) return null;
  const last = done[done.length - 1];
  const prev = done[done.length - 2];
  const d1 = pct(last.close, prev.close);
  return { asOf: last.day, value: last.close, prev: prev.close, change: r(last.close - prev.close, 4), d1: d1 === null ? null : r(d1), d5: changePct5(done.map((b) => b.close)), final: true, open: last.open, high: last.high, low: last.low };
}

export type FxCrossInput = {
  usdkrw: { rows: FxRow[]; live: FxLive | null } | null;
  jpykrw: { rows: FxRow[]; live: FxLive | null } | null;
  usdjpy: WorldRow[] | null;
};

export function computeFxCross(input: FxCrossInput, seed: FxRow[], today: string): FxCross {
  const k = input.usdkrw ? hanaLeg(input.usdkrw.rows, input.usdkrw.live, today) : { leg: null, bars: [] as FxRow[] };
  const j = input.jpykrw ? hanaLeg(input.jpykrw.rows, input.jpykrw.live, today) : { leg: null, bars: [] as FxRow[] };
  const u = input.usdjpy ? worldLeg(input.usdjpy, today) : null;
  const jpy = j.leg
    ? (() => {
        const leg = j.leg;
        const history = mergeHistory(seed, j.bars.filter((b) => b.day < leg.asOf));
        let finalLow: { asOf: string; value: number; low: LowSince } | null = null;
        if (!leg.final && j.bars.length >= 2) {
          const f = j.bars[j.bars.length - 2];
          finalLow = { asOf: f.day, value: f.close, low: lowSince(mergeHistory(seed, j.bars.filter((b) => b.day < f.day)), f.day, f.close) };
        }
        // 최근 10영업일(현재 제외) 중 가장 낮은 종가의 '이후 최저': 현재 값이 저점이 아닐 때(저점 직후 반등) 기준일을 다시 잡아 보여 준다.
        let recentLow: { asOf: string; value: number; low: LowSince } | null = null;
        const window = j.bars.filter((b) => b.day < leg.asOf).slice(-10);
        if (window.length) {
          const m = window.reduce((a, b) => (b.close < a.close || (b.close === a.close && b.day < a.day) ? b : a));
          const rl = lowSince(mergeHistory(seed, j.bars.filter((b) => b.day < m.day)), m.day, m.close);
          if (rl) recentLow = { asOf: m.day, value: m.close, low: rl };
        }
        return { ...leg, low: lowSince(history, leg.asOf, leg.value), historyFrom: history[0]?.day ?? null, historyDays: history.length, finalLow, recentLow };
      })()
    : null;
  // 재정 달러/엔: 원/달러와 원/100엔이 같은 영업일·같은 고시 회차일 때만 계산한다(회차 번호가 같아야 같은 시각의 값).
  let implied: FxCross["implied"] = null;
  if (k.leg && jpy && k.leg.asOf === jpy.asOf && k.leg.round !== null && k.leg.round !== undefined && k.leg.round === jpy.round) {
    const v = k.leg.value / (jpy.value / 100);
    implied = {
      usdjpy: r(v, 2),
      asOf: k.leg.asOf,
      noticeAt: k.leg.noticeAt ?? null,
      label: "하나은행 같은 회차 고시로 계산(원/달러 ÷ 원/100엔 × 100)",
      gapVsMarket: u && u.asOf === k.leg.asOf ? r(v - u.value, 2) : null,
    };
  }
  return {
    available: Boolean(k.leg || jpy || u),
    usdkrw: k.leg,
    jpykrw: jpy,
    usdjpy: u,
    sources: {
      usdkrw: "네이버 금융 · 하나은행 고시(원/달러)",
      jpykrw: "네이버 금융 · 하나은행 고시(원/100엔, 직접 고시값)",
      usdjpy: "네이버 금융 · 레피니티브 일별 종가(달러/엔)",
    },
    missing: ([["usdkrw", k.leg], ["jpykrw", jpy], ["usdjpy", u]] as const).filter(([, v]) => !v).map(([n]) => n),
    implied,
  };
}
