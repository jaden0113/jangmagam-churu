// 푸시 알림을 보낼지 판단하는 순수 함수들(의존성 없음 → scripts/test-market.ts 에서 테스트).
export type Prefs = { target: boolean; stop: boolean; move: boolean; release: boolean; night: boolean; rates: boolean; jpy: boolean; jpyPct: number };
/** 원/엔 급변 알림 임계(전 영업일 고시 대비 |등락률| %). 기본 1.0% = 하나은행 원/100엔 일간 변동의 최근 3년 약 90백분위(월 1~2회). */
export const JPY_PCT_CHOICES = [0.5, 0.7, 1.0, 1.5, 2.0] as const;
export const DEFAULT_JPY_PCT = 1.0;
export const DEFAULT_PREFS: Prefs = { target: true, stop: true, move: true, release: true, night: true, rates: true, jpy: true, jpyPct: DEFAULT_JPY_PCT };
export const BOOL_PREF_KEYS = ["target", "stop", "move", "release", "night", "rates", "jpy"] as const;

/** 저장·입력 값 → 알려진 키만, 불린은 불린만, jpyPct 는 고를 수 있는 값만 남긴다. */
export function sanitizePrefs(input: unknown, base: Prefs = DEFAULT_PREFS): Prefs {
  const next: Prefs = { ...base };
  if (!input || typeof input !== "object") return next;
  const src = input as Record<string, unknown>;
  for (const key of BOOL_PREF_KEYS) if (typeof src[key] === "boolean") next[key] = src[key] as boolean;
  const pct = src.jpyPct;
  if (typeof pct === "number" && (JPY_PCT_CHOICES as readonly number[]).includes(pct)) next.jpyPct = pct;
  return next;
}

export type Notice = { key: string; category: "target" | "stop" | "move" | "release" | "rates" | "jpy"; title: string; body: string; url: string; tag: string };

export type CardLike = {
  symbol: string;
  name: string;
  currency: "KRW" | "USD";
  price: number;
  changePct: number;
  live: boolean;
  stale: boolean;
  held: { pnlPct: number } | null;
  watch: { targetBuy: number | null; targetSell: number | null; hit: "buy" | "sell" | null } | null;
  plan: { action: string };
};

export type EventLike = {
  id: string;
  name: string;
  releaseMs: number;
  status: string;
  releaseEt: string;
  metrics: { label: string; unit: string; decimals: number; consensus: number | null; previous: number | null }[];
};

export const MOVE_TIERS = [3, 5, 8];
export const STOP_PCT = -8;

const fmtMoney = (v: number, cur: "KRW" | "USD") => (cur === "KRW" ? `${Math.round(v).toLocaleString("ko-KR")}원` : `$${v.toFixed(2)}`);

/** 종목이 속한 시장의 '오늘'(한국 종목=KST, 그 외=뉴욕) 날짜 문자열. 같은 날 같은 알림은 한 번만 보낸다. */
export function dayKeyFor(symbol: string, days: { kr: string; us: string }) {
  return /\.(KS|KQ)$/.test(symbol) ? days.kr : days.us;
}

export function cardNotices(cards: CardLike[], days: { kr: string; us: string }, prefs: Prefs): Notice[] {
  const out: Notice[] = [];
  for (const c of cards) {
    if (!c.live || c.stale) continue; // 장이 닫혀 있거나(휴장 포함) 시세가 오래됐으면 보내지 않는다
    const day = dayKeyFor(c.symbol, days);
    const url = "/now";
    if (prefs.target && c.watch?.hit) {
      const buy = c.watch.hit === "buy";
      const target = buy ? c.watch.targetBuy : c.watch.targetSell;
      out.push({
        key: `target:${c.symbol}:${c.watch.hit}:${day}`,
        category: "target",
        title: `${c.name} ${buy ? "매수" : "매도"} 목표가 도달`,
        body: `현재 ${fmtMoney(c.price, c.currency)} · 목표 ${target === null ? "-" : fmtMoney(target, c.currency)}`,
        url,
        tag: `target-${c.symbol}`,
      });
    }
    if (prefs.stop && c.held && (c.plan.action === "stop" || c.held.pnlPct <= STOP_PCT)) {
      out.push({
        key: `stop:${c.symbol}:${day}`,
        category: "stop",
        title: `${c.name} 손절 기준 도달`,
        body: `평균단가 대비 ${c.held.pnlPct >= 0 ? "+" : ""}${c.held.pnlPct.toFixed(1)}% · 현재 ${fmtMoney(c.price, c.currency)}`,
        url,
        tag: `stop-${c.symbol}`,
      });
    }
    if (prefs.move && (c.held || c.watch)) {
      const tier = [...MOVE_TIERS].reverse().find((t) => Math.abs(c.changePct) >= t);
      if (tier) {
        const up = c.changePct > 0;
        out.push({
          key: `move:${c.symbol}:${day}:${up ? "up" : "dn"}${tier}`,
          category: "move",
          title: `${c.name} ${up ? "급등" : "급락"} ${up ? "▲" : "▼"}${Math.abs(c.changePct).toFixed(1)}%`,
          body: `전일 대비 · 현재 ${fmtMoney(c.price, c.currency)}`,
          url,
          tag: `move-${c.symbol}`,
        });
      }
    }
  }
  return out;
}

const fmtNum = (v: number, d: number) => v.toLocaleString("ko-KR", { minimumFractionDigits: d, maximumFractionDigits: d });

function kstParts(ms: number) {
  const k = new Date(ms + 9 * 3600 * 1000);
  return { h: k.getUTCHours(), mm: String(k.getUTCMinutes()).padStart(2, "0"), day: `${k.getUTCMonth() + 1}/${k.getUTCDate()}` };
}

/** 발표 30분 전(25~31분 사이에 한 번). 휴장일에 걸린 발표는 보내지 않는다(isUsHoliday). */
export function releaseNotices(events: EventLike[], nowMs: number, prefs: Prefs, isUsHoliday: (etDate: string) => boolean): Notice[] {
  if (!prefs.release) return [];
  const out: Notice[] = [];
  for (const e of events) {
    const left = e.releaseMs - nowMs;
    if (left <= 0 || left > 31 * 60_000) continue;
    if (e.status !== "upcoming") continue;
    if (isUsHoliday(e.releaseEt.slice(0, 10))) continue;
    const k = kstParts(e.releaseMs);
    if (!prefs.night && k.h >= 0 && k.h < 7) continue;
    const m = e.metrics[0];
    const cons = m && m.consensus !== null ? `예상 ${fmtNum(m.consensus, m.decimals)}${m.unit === "%" ? "%" : ""}` : "예상치 없음";
    const prev = m && m.previous !== null ? ` · 직전 ${fmtNum(m.previous, m.decimals)}${m.unit === "%" ? "%" : ""}` : "";
    out.push({
      key: `release:${e.id}`,
      category: "release",
      title: `30분 뒤 발표: ${e.name}`,
      body: `한국시간 ${k.day} ${String(k.h).padStart(2, "0")}:${k.mm} · ${m ? m.label + " " : ""}${cons}${prev}`,
      url: "/future#macro",
      tag: `release-${e.id}`,
    });
  }
  return out;
}

/** 이미 보낸 알림을 빼고, 한 번에 너무 많이 보내지 않게 자른다. */
export function filterNew(notices: Notice[], sent: Record<string, number>, max = 6): Notice[] {
  const seen = new Set<string>();
  const out: Notice[] = [];
  for (const n of notices) {
    if (sent[n.key] || seen.has(n.key)) continue;
    seen.add(n.key);
    out.push(n);
    if (out.length >= max) break;
  }
  return out;
}

export type RateState = "above" | "below";
export const RATE_LEVEL = 5;
/** 5% 바로 위아래에서 오르내리며 알림이 반복되지 않게 하는 여유폭(%p). 5.00 이상이면 above, 4.98 미만이면 below. */
export const RATE_BAND = 0.02;

/**
 * 미국 10년물이 5%를 넘거나(돌파) 아래로 내려오면(이탈) 알림을 만든다. 이전 상태(prev)는 호출하는 쪽이 저장한다.
 * 처음 보는 값(prev 가 null)은 알림 없이 상태만 기록한다 → 이미 5% 위인 채로 켜도 알림이 쏟아지지 않는다.
 */
export function rateNotice(level: number | null, asOf: string, prev: RateState | null, prefs: Prefs): { notice: Notice | null; next: RateState | null } {
  if (level === null || !Number.isFinite(level)) return { notice: null, next: prev };
  let next: RateState;
  if (level >= RATE_LEVEL) next = "above";
  else if (level < RATE_LEVEL - RATE_BAND) next = "below";
  else next = prev ?? "below";
  if (!prev || prev === next || !prefs.rates) return { notice: null, next };
  const up = next === "above";
  return {
    next,
    notice: {
      key: `rates:us10y:${up ? "up" : "down"}:${asOf}`,
      category: "rates",
      title: up ? "미국 10년물 5% 돌파" : "미국 10년물 5% 아래로 내려옴",
      body: `현재 ${level.toFixed(3)}% · ${up ? "5% 위" : "5% 밑"} ${Math.abs((level - RATE_LEVEL) * 100).toFixed(1)}bp`,
      url: "/now#insights",
      tag: "rates-us10y",
    },
  };
}

export type JpyLeg = { asOf: string; value: number; prev: number | null; d1: number | null; final: boolean; noticeAt?: string | null };

/**
 * 원/100엔(하나은행 고시)이 전 영업일 대비 |등락률| ≥ prefs.jpyPct 이면 알림. 영업일·방향마다 한 번(key 로 중복 제거).
 * 새벽(00~07시)은 prefs.night 가 꺼져 있으면 보내지 않는다.
 */
export function jpyNotice(leg: JpyLeg | null | undefined, prefs: Prefs, nowMs: number): Notice | null {
  if (!prefs.jpy || !leg || leg.d1 === null || !Number.isFinite(leg.d1)) return null;
  if (Math.abs(leg.d1) < prefs.jpyPct) return null;
  if (!prefs.night && kstParts(nowMs).h < 7) return null;
  const up = leg.d1 > 0;
  return {
    key: `jpy:${leg.asOf}:${up ? "up" : "dn"}`,
    category: "jpy",
    title: `원/엔 ${up ? "급등" : "급락"} ${up ? "▲" : "▼"}${Math.abs(leg.d1).toFixed(2)}%`,
    body: `100엔당 ${fmtNum(leg.value, 2)}원${leg.prev !== null ? ` · 전 영업일 ${fmtNum(leg.prev, 2)}원` : ""} · 하나은행 고시${leg.noticeAt ? ` ${leg.noticeAt}` : ""}${leg.final ? "" : "(잠정)"} · 기준 ±${prefs.jpyPct}%`,
    url: "/now#insights",
    tag: "jpy-krw",
  };
}
