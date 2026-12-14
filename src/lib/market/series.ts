import { changePct5 } from "./fx-cross";
import type { Bar } from "./indicators";
import { barDay, FX_SYMBOL, fetchNaverBars, fetchNaverFxLive, fetchNaverFxRows, fetchNaverQuote, mergeFxLive, naverCode, priorBarClose } from "./naver";

export type Series = {
  symbol: string;
  currency: "KRW" | "USD";
  shortName: string | null;
  bars: Bar[];
  price: number;
  /** 가장 최근 시세 시각(ISO) */
  quoteAt: string | null;
  /** 시세 시각이 속한 거래소 현지 날짜 YYYY-MM-DD */
  quoteDay: string | null;
  /** 마지막 일봉이 시세 날짜와 같은 날(진행 중이거나 방금 끝난 봉)인가 */
  lastBarIsToday: boolean;
  /** 현재가 직전 기준가(전일 종가) */
  prevClose: number;
  stale: boolean;
  /** 원/달러: 하나은행 고시의 등락률 그대로(전일 대비 % 표시에 쓴다) */
  officialChangePct?: number | null;
  /** 원/달러: quoteAt 이 하나은행 현재 고시 회차의 시각인가(회차가 없어 만든 대체 시각이면 false) */
  fxNotice?: boolean;
  /** 원/달러: changePct5 로 계산한 5거래일 변화율(%). 타일·표·삼각 카드가 같은 값을 쓴다. */
  d5?: number | null;
};

type Row = { at: number; series: Series };
const TTL_MS = 3 * 60 * 1000;
/** 원/달러는 하나은행 고시회차가 1분 안팎마다 바뀌므로 짧게 캐시한다 */
const FX_TTL_MS = 45 * 1000;
const STALE_MAX_MS = 6 * 60 * 60 * 1000;
const g = globalThis as typeof globalThis & { __magamSeries?: Map<string, Row> };
const cache = (g.__magamSeries ??= new Map<string, Row>());
const HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];

type Chart = {
  chart?: {
    result?: {
      meta: {
        symbol: string;
        currency?: string;
        shortName?: string;
        regularMarketPrice?: number;
        regularMarketTime?: number;
        gmtoffset?: number;
        chartPreviousClose?: number;
      };
      timestamp?: number[];
      indicators?: {
        quote?: { open?: (number | null)[]; high?: (number | null)[]; low?: (number | null)[]; close?: (number | null)[]; volume?: (number | null)[] }[];
      };
    }[];
  };
};

function dayStr(epochSeconds: number, offset: number) {
  return new Date((epochSeconds + offset) * 1000).toISOString().slice(0, 10);
}

/** 한국 종목: 네이버(KRX) 일봉과 현재가. 실패하면 null 을 돌려 Yahoo 로 대체한다. */
async function fetchNaverSeries(symbol: string): Promise<Series | null> {
  const code = naverCode(symbol);
  if (!code) return null;
  try {
    const [bars, quote] = await Promise.all([fetchNaverBars(code), fetchNaverQuote(code)]);
    if (!bars.length) return null;
    const last = bars[bars.length - 1];
    // 장중에 오늘 봉이 아직 없으면 현재가로 임시 봉을 붙인다
    if (quote.tradedDay && barDay(last) < quote.tradedDay) {
      const [y, m, d] = quote.tradedDay.split("-").map(Number);
      bars.push({ t: Date.UTC(y, m - 1, d) / 1000, o: null, h: quote.price, l: quote.price, c: quote.price, v: null });
    } else if (quote.tradedDay && barDay(last) === quote.tradedDay) {
      bars[bars.length - 1] = { ...last, c: quote.price, h: Math.max(last.h, quote.price), l: Math.min(last.l, quote.price) };
    }
    const lastBarIsToday = quote.tradedDay !== null && barDay(bars[bars.length - 1]) === quote.tradedDay;
    // 전일 종가는 종가와 같은 KRX 일봉 계열의 직전 봉이다. /basic 의 '전일 대비'(통합 시세 기준)는 일봉을 못 받았을 때만 대체로 쓴다.
    const prevClose = lastBarIsToday ? (priorBarClose(bars, quote.tradedDay) ?? quote.prevClose) : bars[bars.length - 1].c;
    return {
      symbol,
      currency: "KRW",
      shortName: quote.name,
      bars,
      price: quote.price,
      quoteAt: quote.tradedAt,
      quoteDay: quote.tradedDay,
      lastBarIsToday,
      prevClose,
      stale: false,
    };
  } catch {
    return null;
  }
}

/** 원/달러: 서울 하나은행 고시 일별 계열(네이버). 못 받으면 null 을 돌려 Yahoo 로 대체한다. */
async function fetchFxSeries(): Promise<Series | null> {
  try {
    const [list, live] = await Promise.all([fetchNaverFxRows(60), fetchNaverFxLive().catch(() => null)]);
    // 목록은 고시 회차보다 늦게 갱신되므로 오늘 값은 현재 고시(소수점 그대로)로 덮어쓴다
    const m = mergeFxLive(list, live);
    const bars: Bar[] = m.rows.map((r) => {
      const [y, d0, d1] = r.day.split("-").map(Number);
      return { t: Date.UTC(y, d0 - 1, d1) / 1000, o: null, h: r.close, l: r.close, c: r.close, v: null };
    });
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const isToday = m.day === today || m.live; // 고시회차는 자정 뒤에도 같은 영업일로 이어진다
    return {
      symbol: FX_SYMBOL,
      currency: "KRW",
      shortName: "원/달러(하나은행 고시)",
      bars,
      price: m.price,
      quoteAt: m.at ?? new Date().toISOString(),
      quoteDay: m.day,
      lastBarIsToday: isToday,
      prevClose: m.prevClose,
      officialChangePct: m.ratio,
      fxNotice: Boolean(m.live && m.at),
      d5: changePct5(bars.map((b) => b.c)),
      stale: false,
    };
  } catch {
    return null;
  }
}

async function fetchSeries(symbol: string): Promise<Series | null> {
  const naver = symbol === FX_SYMBOL ? await fetchFxSeries() : await fetchNaverSeries(symbol);
  if (naver) return naver;
  let lastError: unknown = null;
  for (const host of HOSTS) {
    try {
      const response = await fetch(`https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?range=1y&interval=1d`, {
        headers: { "user-agent": "Mozilla/5.0 (compatible; magam-brief)", accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
      });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`Yahoo ${response.status}`);
      const body = (await response.json()) as Chart;
      const result = body.chart?.result?.[0];
      if (!result) return null;
      const q = result.indicators?.quote?.[0];
      const stamps = result.timestamp ?? [];
      const offset = result.meta.gmtoffset ?? 0;
      const bars: Bar[] = [];
      stamps.forEach((t, i) => {
        const c = q?.close?.[i];
        const h = q?.high?.[i];
        const l = q?.low?.[i];
        if (typeof c === "number" && typeof h === "number" && typeof l === "number") {
          const o = q?.open?.[i];
          const v = q?.volume?.[i];
          bars.push({ t, o: typeof o === "number" ? o : null, h, l, c, v: typeof v === "number" ? v : null });
        }
      });
      if (!bars.length) return null;
      const meta = result.meta;
      const price = typeof meta.regularMarketPrice === "number" ? meta.regularMarketPrice : bars[bars.length - 1].c;
      const quoteDay = meta.regularMarketTime ? dayStr(meta.regularMarketTime, offset) : null;
      const lastDay = dayStr(bars[bars.length - 1].t, offset);
      const lastBarIsToday = quoteDay !== null && lastDay === quoteDay;
      const prevClose = lastBarIsToday ? (bars.length >= 2 ? bars[bars.length - 2].c : bars[0].c) : bars[bars.length - 1].c;
      const currency = meta.currency === "KRW" ? "KRW" : meta.currency === "USD" ? "USD" : /\.(KS|KQ)$|^\^K/.test(symbol) ? "KRW" : "USD";
      return {
        symbol: meta.symbol || symbol,
        currency,
        shortName: meta.shortName ?? null,
        bars,
        price,
        quoteAt: meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString() : null,
        quoteDay,
        lastBarIsToday,
        prevClose,
        stale: false,
      };
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError) throw lastError;
  return null;
}

export async function getSeries(symbol: string): Promise<Series | null> {
  const key = symbol.toUpperCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (key === FX_SYMBOL ? FX_TTL_MS : TTL_MS)) return hit.series;
  try {
    const series = await fetchSeries(key);
    if (series) cache.set(key, { at: Date.now(), series });
    return series;
  } catch {
    if (hit && Date.now() - hit.at < STALE_MAX_MS) return { ...hit.series, stale: true };
    return null;
  }
}
