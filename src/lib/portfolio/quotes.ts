import { knownName, resolveAlias } from "./names";
import { FX_SYMBOL, fetchNaverBars, fetchNaverFxLive, fetchNaverFxRows, fetchNaverQuote, mergeFxLive, naverCode, priorBarClose } from "../market/naver";

export type MarketQuote = {
  symbol: string;
  name: string;
  currency: "KRW" | "USD";
  price: number;
  prevClose: number;
  change: number;
  changePct: number;
  asOf: string | null;
  stale: boolean;
};

type CacheRow = { at: number; quote: MarketQuote };

const TTL_MS = 3 * 60 * 1000;
const STALE_MAX_MS = 6 * 60 * 60 * 1000;
const globalCache = globalThis as typeof globalThis & { __magamQuotes?: Map<string, CacheRow> };
const cache = (globalCache.__magamQuotes ??= new Map<string, CacheRow>());

const HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];

type ChartResponse = {
  chart?: {
    result?: {
      meta: {
        symbol: string;
        currency?: string;
        shortName?: string;
        longName?: string;
        regularMarketPrice?: number;
        regularMarketTime?: number;
        gmtoffset?: number;
      };
      timestamp?: number[];
      indicators?: { quote?: { close?: (number | null)[] }[] };
    }[];
    error?: { description?: string } | null;
  };
};

function dayKey(epochSeconds: number, offsetSeconds: number) {
  return Math.floor((epochSeconds + offsetSeconds) / 86400);
}

/** 한국 종목은 네이버(KRX) 시세를 우선 쓰고, 실패하면 Yahoo 로 대체한다. */
async function fetchNaverMarketQuote(symbol: string): Promise<MarketQuote | null> {
  const code = naverCode(symbol);
  if (!code) return null;
  try {
    const [q, bars] = await Promise.all([fetchNaverQuote(code), fetchNaverBars(code, 20).catch(() => [])]);
    // 등락 기준은 KRX 일봉의 직전 봉 종가(종가와 같은 계열). 일봉을 못 받았을 때만 /basic 의 전일가를 쓴다.
    const prevClose = priorBarClose(bars, q.tradedDay) ?? q.prevClose;
    const change = q.price - prevClose;
    return {
      symbol,
      name: knownName(symbol) ?? q.name ?? symbol,
      currency: "KRW",
      price: q.price,
      prevClose,
      change,
      changePct: prevClose ? (change / prevClose) * 100 : 0,
      asOf: q.tradedAt,
      stale: false,
    };
  } catch {
    return null;
  }
}

/** 원/달러는 서울 하나은행 고시(네이버) 한 계열만 쓴다. 전일 대비는 같은 계열의 직전 행. */
async function fetchNaverFxQuote(): Promise<MarketQuote | null> {
  try {
    const [list, live] = await Promise.all([fetchNaverFxRows(10), fetchNaverFxLive().catch(() => null)]);
    const m = mergeFxLive(list, live);
    // 현재값 = 고시 closePrice, 등락 = 고시 fluctuations(전일 = 현재값 − 등락), 등락률 = 고시 fluctuationsRatio 그대로
    return {
      symbol: FX_SYMBOL,
      name: knownName(FX_SYMBOL) ?? "원/달러",
      currency: "KRW",
      price: m.price,
      prevClose: m.prevClose,
      change: m.change,
      changePct: m.ratio ?? (m.prevClose ? (m.change / m.prevClose) * 100 : 0),
      asOf: m.at ?? new Date().toISOString(),
      stale: false,
    };
  } catch {
    return null;
  }
}

async function fetchChart(symbol: string): Promise<MarketQuote | null> {
  const naver = symbol === FX_SYMBOL ? await fetchNaverFxQuote() : await fetchNaverMarketQuote(symbol);
  if (naver) return naver;
  let lastError: unknown = null;
  for (const host of HOSTS) {
    try {
      const response = await fetch(
        `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`,
        {
          headers: { "user-agent": "Mozilla/5.0 (compatible; magam-brief)", accept: "application/json" },
          cache: "no-store",
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`Yahoo ${response.status}`);
      const body = (await response.json()) as ChartResponse;
      const result = body.chart?.result?.[0];
      if (!result) return null;
      const meta = result.meta;
      const closes = result.indicators?.quote?.[0]?.close ?? [];
      const stamps = result.timestamp ?? [];
      const bars: { t: number; c: number }[] = [];
      closes.forEach((close, index) => {
        if (typeof close === "number" && Number.isFinite(close) && stamps[index] !== undefined) {
          bars.push({ t: stamps[index], c: close });
        }
      });
      const price =
        typeof meta.regularMarketPrice === "number" ? meta.regularMarketPrice : bars[bars.length - 1]?.c;
      if (typeof price !== "number" || !Number.isFinite(price)) return null;
      const offset = meta.gmtoffset ?? 0;
      let prev = price;
      if (bars.length >= 2) {
        const last = bars[bars.length - 1];
        const sameDay =
          meta.regularMarketTime !== undefined && dayKey(last.t, offset) === dayKey(meta.regularMarketTime, offset);
        prev = sameDay ? bars[bars.length - 2].c : last.c;
      } else if (bars.length === 1) {
        prev = bars[0].c;
      }
      const currency = meta.currency === "USD" ? "USD" : meta.currency === "KRW" ? "KRW" : symbol.match(/\.(KS|KQ)$/) ? "KRW" : "USD";
      const change = price - prev;
      return {
        symbol: meta.symbol || symbol,
        name: knownName(symbol) ?? meta.shortName ?? meta.longName ?? symbol,
        currency,
        price,
        prevClose: prev,
        change,
        changePct: prev ? (change / prev) * 100 : 0,
        asOf: meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString() : null,
        stale: false,
      };
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError) throw lastError;
  return null;
}

/** Quote for an exact Yahoo symbol. Cached for a few minutes; falls back to the last good value. */
export async function getQuote(symbol: string): Promise<MarketQuote | null> {
  const key = symbol.toUpperCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.quote;
  try {
    const quote = await fetchChart(key);
    if (quote) cache.set(key, { at: Date.now(), quote });
    return quote;
  } catch {
    if (hit && Date.now() - hit.at < STALE_MAX_MS) return { ...hit.quote, stale: true };
    return null;
  }
}

export async function getQuotes(symbols: string[]) {
  const unique = [...new Set(symbols.map((s) => s.toUpperCase()))];
  const entries = await Promise.all(unique.map(async (symbol) => [symbol, await getQuote(symbol)] as const));
  return new Map(entries);
}

const FX_FALLBACK = 1350;

export async function getUsdKrw() {
  const quote = await getQuote("KRW=X");
  return { rate: quote?.price ?? FX_FALLBACK, live: Boolean(quote) };
}

/**
 * Turn what the user typed into a Yahoo symbol.
 * 005930 -> 005930.KS (or .KQ for KOSDAQ), 삼성전자 -> 005930.KS, AAPL -> AAPL.
 */
export async function resolveSymbol(raw: string): Promise<{ symbol: string; quote: MarketQuote } | null> {
  const input = resolveAlias(raw).trim().toUpperCase();
  if (!input) return null;
  if (/^\d{6}$/.test(input)) {
    for (const suffix of [".KS", ".KQ"]) {
      const quote = await getQuote(input + suffix);
      if (quote) return { symbol: input + suffix, quote };
    }
    return null;
  }
  if (!/^[A-Z0-9.^=\-]{1,15}$/.test(input)) return null;
  const quote = await getQuote(input);
  return quote ? { symbol: quote.symbol.toUpperCase(), quote } : null;
}
