import { isAuthed } from "../auth";
import { loadWatchOnly } from "./personal";
import { knownName } from "../portfolio/names";
import { computeIndicators, type Indicators } from "./indicators";
import { buildPlan, type Plan } from "./strategy";
import { krSession, usSession, type SessionInfo } from "./session";
import { getSeries, type Series } from "./series";
import { readFuture, type VolRow } from "./future-data";

export type Tile = {
  symbol: string;
  name: string;
  group: "kr" | "us" | "fx" | "fut";
  currency: "KRW" | "USD";
  price: number;
  change: number;
  changePct: number;
  quoteAt: string | null;
  /** 원/달러 타일: quoteAt 이 하나은행 현재 고시 회차 시각일 때 true(화면의 다른 원/달러 값과 맞추는 데 쓴다) */
  fxNotice?: boolean;
  stale: boolean;
  rsi: number | null;
  /** 20일선 대비 % */
  vsMa20: number | null;
  trend: string;
  /** 원/달러 5거래일 변화율(%). 다른 타일은 null. */
  d5: number | null;
};

export type CardVol = { up1: number; above1: number; below1: number; th1: number; n: number; sigmaDailyPct: number; periodEnd: string };

export type Card = {
  symbol: string;
  name: string;
  currency: "KRW" | "USD";
  price: number;
  change: number;
  changePct: number;
  quoteAt: string | null;
  stale: boolean;
  spark: number[];
  ma20Spark: (number | null)[];
  ind: Indicators;
  plan: Plan;
  held: { qty: number; avgPrice: number; pnl: number; pnlPct: number; value: number } | null;
  watch: { targetBuy: number | null; targetSell: number | null; hit: "buy" | "sell" | null; note: string } | null;
  core: boolean;
  vol: CardVol | null;
  /** 이 종목이 장중인지(지표 해석에 쓰는 표시) */
  live: boolean;
};

export type Alert = {
  id: string;
  level: "high" | "info";
  symbol: string;
  name: string;
  text: string;
  kind: string;
};

export type NowPayload = {
  ok: true;
  asOf: string;
  asOfKst: string;
  sessions: { kr: SessionInfo; us: SessionInfo };
  holidayHint: string | null;
  tiles: Tile[];
  cards: Card[];
  alerts: Alert[];
  alertCount: number;
  personal: boolean;
  summary: { holdingCount: number; pnlKrw: number | null } | null;
  missing: string[];
};

const TILES: { symbol: string; name: string; group: Tile["group"] }[] = [
  { symbol: "^KS11", name: "코스피", group: "kr" },
  { symbol: "^KQ11", name: "코스닥", group: "kr" },
  { symbol: "KRW=X", name: "원/달러", group: "fx" },
  { symbol: "^GSPC", name: "S&P 500", group: "us" },
  { symbol: "^IXIC", name: "나스닥", group: "us" },
  { symbol: "NQ=F", name: "나스닥 선물", group: "fut" },
  { symbol: "ES=F", name: "S&P 선물", group: "fut" },
];
const CORE = ["005930.KS", "000660.KS"];

const isKr = (symbol: string) => /\.(KS|KQ)$|^\^K/.test(symbol);

function liveFlag(symbol: string, sessions: { kr: SessionInfo; us: SessionInfo }, series: Series) {
  if (!series.lastBarIsToday) return false;
  if (isKr(symbol)) return sessions.kr.open;
  if (symbol.endsWith("=X") || symbol.endsWith("=F")) return true;
  return sessions.us.open;
}

function seoulStamp(date: Date) {
  const f = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "numeric",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const m: Record<string, string> = {};
  for (const p of f.formatToParts(date)) m[p.type] = p.value;
  return `${m.month}/${m.day}(${m.weekday}) ${m.hour}:${m.minute}`;
}

function trendText(ind: Indicators | null) {
  if (!ind || ind.ma20 === null) return "지표 부족";
  const above20 = ind.price > ind.ma20;
  if (ind.ma60 !== null) {
    if (above20 && ind.ma20 > ind.ma60) return "상승 추세(정배열)";
    if (!above20 && ind.ma20 < ind.ma60) return "하락 추세(역배열)";
  }
  return above20 ? "20일선 위" : "20일선 아래";
}

function volFor(symbol: string, rows: VolRow[]): CardVol | null {
  const id = symbol.replace(/\.(KS|KQ)$/, "").replace(/^\^/, "");
  const row = rows.find((r) => r.id === id);
  if (!row) return null;
  return {
    up1: row.h1.mc.up,
    above1: row.h1.mc.above,
    below1: row.h1.mc.below,
    th1: row.h1.threshold,
    n: row.nObs,
    sigmaDailyPct: row.sigmaDailyPct,
    periodEnd: row.periodEnd,
  };
}

async function fetchSeriesMap(symbols: string[]) {
  const settled = await Promise.allSettled(symbols.map(async (s) => [s, await getSeries(s)] as const));
  const map = new Map<string, Series | null>();
  settled.forEach((result, i) => {
    map.set(symbols[i], result.status === "fulfilled" ? result.value[1] : null);
  });
  return map;
}

/** `personal`을 주면 요청 쿠키를 보지 않고 그 값을 쓴다(서버 안의 알림·신호 기록 작업용). */
export async function loadNow(opts?: { personal?: boolean }): Promise<NowPayload> {
  const now = new Date();
  const sessions = { kr: krSession(now), us: usSession(now) };
  // 로그인 확인·미래 자료·기본 시세는 서로 기다릴 필요가 없어 같이 받는다.
  const bootstrapSymbols = [...new Set([...TILES.map((t) => t.symbol), ...CORE])];
  const [authed, future, seriesMap] = await Promise.all([
    opts?.personal !== undefined ? Promise.resolve(opts.personal) : isAuthed(),
    readFuture().catch(() => null),
    fetchSeriesMap(bootstrapSymbols),
  ]);
  const personal = authed ? await loadWatchOnly() : null;

  const heldMap = new Map(personal?.holdings.map((h) => [h.symbol.toUpperCase(), h]) ?? []);
  const watchMap = new Map(personal?.watchlist.map((w) => [w.symbol.toUpperCase(), w]) ?? []);
  const stockSymbols = [...new Set([...CORE, ...heldMap.keys(), ...watchMap.keys()])];
  const symbols = [...new Set([...TILES.map((t) => t.symbol), ...stockSymbols])];
  const volRows = future?.volatility ?? [];

  const extra = symbols.filter((s) => !seriesMap.has(s));
  if (extra.length) {
    const extraMap = await fetchSeriesMap(extra);
    for (const [symbol, series] of extraMap) seriesMap.set(symbol, series);
  }
  const missing = symbols.filter((s) => !seriesMap.get(s));

  const indicatorOf = (symbol: string): Indicators | null => {
    const s = seriesMap.get(symbol);
    if (!s) return null;
    return computeIndicators(s.bars, s.price, liveFlag(symbol, sessions, s));
  };

  const tiles: Tile[] = [];
  for (const t of TILES) {
    const s = seriesMap.get(t.symbol);
    if (!s) continue;
    const ind = indicatorOf(t.symbol);
    const change = s.price - s.prevClose;
    tiles.push({
      symbol: t.symbol,
      name: t.name,
      group: t.group,
      currency: s.currency,
      price: s.price,
      change,
      changePct: s.officialChangePct ?? (s.prevClose ? (change / s.prevClose) * 100 : 0),
      quoteAt: s.quoteAt,
      fxNotice: s.fxNotice,
      stale: s.stale,
      rsi: ind?.rsi14 ?? null,
      vsMa20: ind && ind.ma20 ? (s.price / ind.ma20 - 1) * 100 : null,
      trend: trendText(ind),
      d5: s.d5 ?? null,
    });
  }

  const cards: Card[] = [];
  for (const symbol of stockSymbols) {
    const s = seriesMap.get(symbol);
    const ind = indicatorOf(symbol);
    if (!s || !ind) continue;
    const held = heldMap.get(symbol) ?? null;
    const watch = watchMap.get(symbol) ?? null;
    const plan = buildPlan(ind, held ? { qty: held.qty, avgPrice: held.avgPrice } : null, s.currency === "KRW");
    const change = s.price - s.prevClose;
    const closes = s.bars.slice(-60).map((b) => b.c);
    if (liveFlag(symbol, sessions, s) && closes.length) closes[closes.length - 1] = s.price;
    const ma20 = closes.map((_, i) => {
      const from = i - 19;
      if (from < 0) return null;
      const win = closes.slice(from, i + 1);
      return win.reduce((a, b) => a + b, 0) / 20;
    });
    const hit: "buy" | "sell" | null = watch
      ? watch.targetBuy !== null && s.price <= watch.targetBuy
        ? "buy"
        : watch.targetSell !== null && s.price >= watch.targetSell
          ? "sell"
          : null
      : null;
    cards.push({
      symbol,
      name: held?.name || watch?.name || knownName(symbol) || s.shortName || symbol,
      currency: s.currency,
      price: s.price,
      change,
      changePct: s.prevClose ? (change / s.prevClose) * 100 : 0,
      quoteAt: s.quoteAt,
      stale: s.stale,
      spark: closes,
      ma20Spark: ma20,
      ind,
      plan,
      held: held
        ? {
            qty: held.qty,
            avgPrice: held.avgPrice,
            pnl: (s.price - held.avgPrice) * held.qty,
            pnlPct: held.avgPrice ? (s.price / held.avgPrice - 1) * 100 : 0,
            value: s.price * held.qty,
          }
        : null,
      watch: watch ? { targetBuy: watch.targetBuy, targetSell: watch.targetSell, hit, note: watch.note } : null,
      core: CORE.includes(symbol),
      vol: volFor(symbol, volRows),
      live: liveFlag(symbol, sessions, s),
    });
  }
  const order = (c: Card) => (c.held ? 0 : c.watch ? 1 : 2);
  cards.sort((a, b) => order(a) - order(b) || Number(b.plan.action !== "watch") - Number(a.plan.action !== "watch"));

  const alerts = buildAlerts(cards);
  const hint = holidayHint(sessions, seriesMap);
  return {
    ok: true,
    asOf: now.toISOString(),
    asOfKst: seoulStamp(now),
    sessions,
    holidayHint: hint,
    tiles,
    cards,
    alerts,
    alertCount: alerts.filter((a) => a.level === "high").length,
    personal: authed,
    summary: personal ? { holdingCount: personal.holdings.length, pnlKrw: null } : null,
    missing,
  };
}

function holidayHint(sessions: { kr: SessionInfo; us: SessionInfo }, map: Map<string, Series | null>) {
  if (sessions.kr.state === "holiday") return `오늘은 한국거래소 ${sessions.kr.label}입니다. 한국 종목 시세는 직전 거래일 종가예요.`;
  if (sessions.us.state === "holiday") return `미국 증시 ${sessions.us.label} 중이에요. 미국 종목 시세는 직전 거래일 종가예요.`;
  const kospi = map.get("^KS11");
  if (!kospi) return null;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
  if (sessions.kr.state === "regular" && kospi.quoteDay && kospi.quoteDay !== today) {
    return "코스피 시세가 오늘 날짜가 아닙니다. 휴장일이거나 시세가 지연되고 있을 수 있어요.";
  }
  return null;
}

const fmtMoney = (v: number, cur: "KRW" | "USD") => (cur === "KRW" ? `${Math.round(v).toLocaleString("ko-KR")}원` : `$${v.toFixed(2)}`);

export function buildAlerts(cards: Card[]): Alert[] {
  const out: Alert[] = [];
  for (const c of cards) {
    const base = { symbol: c.symbol, name: c.name };
    if (c.watch?.hit === "buy") {
      out.push({ ...base, id: `${c.symbol}:watch-buy`, level: "high", kind: "관심 목표가", text: `매수 목표 ${fmtMoney(c.watch.targetBuy!, c.currency)} 이하 도달 (현재 ${fmtMoney(c.price, c.currency)})` });
    } else if (c.watch?.hit === "sell") {
      out.push({ ...base, id: `${c.symbol}:watch-sell`, level: "high", kind: "관심 목표가", text: `매도 목표 ${fmtMoney(c.watch.targetSell!, c.currency)} 이상 도달 (현재 ${fmtMoney(c.price, c.currency)})` });
    }
    if (c.held) {
      if (c.held.pnlPct <= -8) out.push({ ...base, id: `${c.symbol}:loss`, level: "high", kind: "손실 기준", text: `평균단가 대비 ${c.held.pnlPct.toFixed(1)}% — 손절 기준(-8%) 이하` });
      else if (c.held.pnlPct >= 20) out.push({ ...base, id: `${c.symbol}:gain`, level: "info", kind: "수익 구간", text: `평균단가 대비 +${c.held.pnlPct.toFixed(1)}% — 일부 차익 실현 검토 구간(+20%)` });
    }
    if (Math.abs(c.changePct) >= 3 && (c.held || c.core || c.watch)) {
      out.push({ ...base, id: `${c.symbol}:move`, level: c.held ? "high" : "info", kind: "큰 변동", text: `전일 대비 ${c.changePct > 0 ? "▲" : "▼"}${Math.abs(c.changePct).toFixed(1)}%` });
    }
    const i = c.ind;
    if (c.live && i.prevHigh !== null && c.price > i.prevHigh) out.push({ ...base, id: `${c.symbol}:brk-up`, level: "info", kind: "전일 고가 돌파", text: `전일 고가 ${fmtMoney(i.prevHigh, c.currency)} 위로 올라섬` });
    if (c.live && i.prevLow !== null && c.price < i.prevLow) out.push({ ...base, id: `${c.symbol}:brk-dn`, level: c.held ? "high" : "info", kind: "전일 저가 이탈", text: `전일 저가 ${fmtMoney(i.prevLow, c.currency)} 아래로 내려감` });
    if (i.rsi14 !== null && i.rsi14 >= 70) out.push({ ...base, id: `${c.symbol}:rsi-hi`, level: "info", kind: "RSI 과열", text: `RSI ${i.rsi14.toFixed(0)} (70 이상)` });
    if (i.rsi14 !== null && i.rsi14 <= 30) out.push({ ...base, id: `${c.symbol}:rsi-lo`, level: "info", kind: "RSI 과매도", text: `RSI ${i.rsi14.toFixed(0)} (30 이하)` });
    if (i.volRatio !== null && i.volRatio >= 2) out.push({ ...base, id: `${c.symbol}:vol`, level: "info", kind: "거래량 급증", text: `거래량 평균(20일)의 ${i.volRatio.toFixed(1)}배${c.live ? "(장중 누적)" : ""}` });
    if (c.held && (c.plan.action === "stop" || c.plan.action === "sell")) {
      out.push({ ...base, id: `${c.symbol}:plan`, level: "high", kind: "전략 신호", text: `${c.plan.label}: ${c.plan.rationale}` });
    }
  }
  const rank = (a: Alert) => (a.level === "high" ? 0 : 1);
  return out.sort((a, b) => rank(a) - rank(b));
}
