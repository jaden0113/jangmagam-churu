// 한국 종목 시세: 네이버 금융(KRX 체결 기준) 공개 JSON. Yahoo 일봉은 장 마감 동시호가가 반영되기 전 값이 남는 일이 있어
// (예: 2026-11-30 삼성전자 Yahoo 191,700 ↔ KRX 종가 191,100) 한국 종목은 네이버를 우선 쓰고 Yahoo는 대체용으로만 쓴다.
import type { Bar } from "./indicators";

export const KR_STOCK_RE = /^([0-9A-Z]{6})\.(KS|KQ)$/;

export function naverCode(symbol: string): string | null {
  const m = KR_STOCK_RE.exec(symbol.toUpperCase());
  return m ? m[1] : null;
}

const HEADERS = { "user-agent": "Mozilla/5.0 (compatible; magam-brief)", accept: "application/json" };

type BasicResponse = {
  stockName?: string;
  closePrice?: string;
  compareToPreviousClosePrice?: string;
  compareToPreviousPrice?: { name?: string };
  localTradedAt?: string;
  marketStatus?: string;
};

type ChartRow = { localDate: string; closePrice: number; openPrice: number; highPrice: number; lowPrice: number; accumulatedTradingVolume: number };

const num = (text: string | undefined) => {
  const v = Number((text ?? "").replaceAll(",", ""));
  return Number.isFinite(v) ? v : NaN;
};

export type NaverQuote = {
  name: string | null;
  price: number;
  /** /basic 의 '전일 대비' 로 거꾸로 계산한 통합 시세(NXT 포함) 기준 전일가. 등락률의 기준으로 쓰지 말고 priorBarClose() 의 일봉 값을 쓴다
   *  (2026-12-01 삼성전자 191,700 ↔ KRX 일봉 11/30 종가 191,100). 일봉을 못 받았을 때의 대체값으로만 쓴다. */
  prevClose: number;
  /** 체결 시각(ISO, +09:00 → UTC 변환) */
  tradedAt: string | null;
  /** 체결 날짜 YYYY-MM-DD (KST) */
  tradedDay: string | null;
  status: string | null;
};

export async function fetchNaverQuote(code: string): Promise<NaverQuote> {
  const response = await fetch(`https://m.stock.naver.com/api/stock/${code}/basic`, { headers: HEADERS, cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Naver ${response.status}`);
  const body = (await response.json()) as BasicResponse;
  const price = num(body.closePrice);
  const diff = num(body.compareToPreviousClosePrice);
  if (!Number.isFinite(price) || price <= 0) throw new Error("Naver 시세 없음");
  const falling = /FALL|LOWER/i.test(body.compareToPreviousPrice?.name ?? "");
  const prevClose = Number.isFinite(diff) ? price + (falling ? diff : -diff) : price;
  const tradedAt = body.localTradedAt ? new Date(body.localTradedAt).toISOString() : null;
  const tradedDay = body.localTradedAt ? body.localTradedAt.slice(0, 10) : null;
  return { name: body.stockName ?? null, price, prevClose, tradedAt, tradedDay, status: body.marketStatus ?? null };
}

function ymd(date: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(date).replaceAll("-", "");
}

export async function fetchNaverBars(code: string, days = 400): Promise<Bar[]> {
  const end = new Date(Date.now() + 24 * 3600 * 1000);
  const start = new Date(Date.now() - days * 24 * 3600 * 1000);
  const response = await fetch(`https://api.stock.naver.com/chart/domestic/item/${code}/day?startDateTime=${ymd(start)}&endDateTime=${ymd(end)}`, {
    headers: HEADERS,
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`Naver chart ${response.status}`);
  const rows = (await response.json()) as ChartRow[];
  if (!Array.isArray(rows)) throw new Error("Naver chart 형식");
  const bars: Bar[] = [];
  for (const r of rows) {
    if (!/^\d{8}$/.test(r.localDate) || !(r.closePrice > 0)) continue;
    const t = Date.UTC(Number(r.localDate.slice(0, 4)), Number(r.localDate.slice(4, 6)) - 1, Number(r.localDate.slice(6, 8))) / 1000;
    bars.push({ t, o: r.openPrice > 0 ? r.openPrice : null, h: r.highPrice, l: r.lowPrice, c: r.closePrice, v: r.accumulatedTradingVolume ?? null });
  }
  bars.sort((a, b) => a.t - b.t);
  return bars;
}

/**
 * KRX 일봉 기준 전일 종가: 체결일(tradedDay) 이전의 마지막 봉의 종가. 종가와 전일 종가를 같은 일봉 계열에서 가져와
 * 등락률이 /basic·polling 의 pcv 와 섞이지 않게 한다. 그 날 이전 봉이 없으면 null.
 */
export function priorBarClose(bars: Bar[], tradedDay: string | null): number | null {
  if (!tradedDay) return null;
  for (let i = bars.length - 1; i >= 0; i -= 1) {
    if (barDay(bars[i]) < tradedDay) return bars[i].c;
  }
  return null;
}

/** 일봉 날짜 문자열(KST). 봉의 t 는 그 날짜 UTC 자정으로 저장한다. */
export const barDay = (bar: Bar) => new Date(bar.t * 1000).toISOString().slice(0, 10);

export const FX_SYMBOL = "KRW=X";

/**
 * 원/달러: 서울 하나은행 고시(네이버 마켓인덱스 FX_USDKRW) 일별 계열. 야후 KRW=X 는 UTC 일봉이라 전일 기준이 서울 고시와 어긋나
 * 등락 부호가 반대로 나온 적이 있다(2026-12-02 야후 +0.11% ↔ 하나은행 −0.23%). 원/달러는 이 한 계열만 쓴다.
 * 오늘 행은 장중 고시, 전일 대비는 같은 계열의 직전 행이다.
 */
export type FxRow = { day: string; close: number };

export function parseFxRows(rows: unknown): FxRow[] {
  if (!Array.isArray(rows)) return [];
  const out: FxRow[] = [];
  for (const r of rows as { localTradedAt?: string; closePrice?: string }[]) {
    const day = (r.localTradedAt ?? "").slice(0, 10);
    const close = num(r.closePrice);
    if (/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(close) && close > 0) out.push({ day, close });
  }
  out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return out;
}

export async function fetchNaverFxRows(size = 60): Promise<FxRow[]> {
  const response = await fetch(`https://api.stock.naver.com/marketindex/exchange/FX_USDKRW/prices?page=1&pageSize=${size}`, {
    headers: HEADERS,
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Naver FX ${response.status}`);
  const rows = parseFxRows(await response.json());
  if (rows.length < 2) throw new Error("Naver FX 비어 있음");
  return rows;
}

export type FxLive = { price: number; change: number; ratio: number | null; prevClose: number; day: string; at: string | null; round: number | null };

/**
 * 원/달러 현재 고시(하나은행 고시회차). 일별 목록(/prices)은 고시 회차보다 늦게 갱신돼 소수점이 다른 값을 줄 수 있다.
 * 오늘 값과 전일 대비는 이 응답의 closePrice·fluctuations(부호 포함)를 그대로 쓰고 원 단위로 반올림하지 않는다.
 * 예) closePrice 1,324.60 · fluctuations −4.40 → 전일 종가 1,329.00, 등락률 −0.33%(원 단위 반올림 1,324 로 계산하면 −0.38%).
 */
export function parseFxLive(body: unknown): FxLive | null {
  const info = (body as { exchangeInfo?: Record<string, unknown> } | null)?.exchangeInfo;
  if (!info || typeof info !== "object") return null;
  const price = num(info.closePrice as string | undefined);
  const change = num(info.fluctuations as string | undefined);
  const ratio = num(info.fluctuationsRatio as string | undefined);
  const stamp = typeof info.localTradedAt === "string" ? info.localTradedAt : "";
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(change) || !/^\d{4}-\d{2}-\d{2}/.test(stamp)) return null;
  const at = stamp.length > 10 && !Number.isNaN(new Date(stamp).getTime()) ? new Date(stamp).toISOString() : null;
  return {
    price,
    change,
    ratio: Number.isFinite(ratio) ? ratio : null,
    prevClose: Math.round((price - change) * 10_000) / 10_000,
    day: stamp.slice(0, 10),
    at,
    round: typeof info.degreeCount === "number" ? info.degreeCount : null,
  };
}

export async function fetchNaverFxLive(): Promise<FxLive> {
  const response = await fetch("https://api.stock.naver.com/marketindex/exchange/FX_USDKRW", { headers: HEADERS, cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Naver FX live ${response.status}`);
  const live = parseFxLive(await response.json());
  if (!live) throw new Error("Naver FX live 형식");
  return live;
}

export type FxMerged = {
  rows: FxRow[];
  price: number;
  /** 현재값 − 등락. 현재 고시를 붙인 경우 항상 고시의 fluctuations 로 만든다 */
  prevClose: number;
  change: number;
  /** 고시의 등락률 그대로(없으면 null) */
  ratio: number | null;
  at: string | null;
  /** 하나은행 고시 영업일(목록의 날짜). 자정이 지나도 같은 영업일의 고시회차가 이어진다 */
  day: string;
  live: boolean;
  matched: boolean;
  round: number | null;
};

/**
 * 일별 목록(/prices)에 현재 고시(live)를 붙인다. 두 출처를 섞어 값이 어긋나지 않게 하는 게 목적이다.
 * 하나은행 고시의 날짜는 영업일이라 자정이 지나도 같은 영업일의 고시회차가 이어지고(12/3 00:22 에도 12/2 행의 회차),
 * 목록의 마지막 행은 현재 고시를 따라 움직인다. live.day(자정 이후면 12/3)를 새 날짜로 붙이면 같은 값이 두 행으로 갈라져
 * 전일이 어긋난다(1,326.2 / 전일 1,326.4 / −0.02%). live.prevClose(현재값 − 등락)가 목록의 어느 행 종가와 같은지로 영업일을 정한다.
 *  - 직전 행 종가와 같으면 마지막 행이 현재 영업일 → 마지막 행 값을 현재 고시로 바꾼다
 *  - 마지막 행 종가와 같고 live.day 가 더 늦으면 새 영업일 → 한 행 붙인다
 *  - 어느 쪽도 아니면(목록이 아직 못 따라옴) 마지막 행을 바꾸고 matched=false
 * 현재 고시가 있으면 가격·등락·등락률은 모두 고시 값 그대로, 전일 = 현재값 − 등락.
 */
export function mergeFxLive(rows: FxRow[], live: FxLive | null): FxMerged {
  const last = rows[rows.length - 1];
  if (!live || !last) {
    const prior = rows.length >= 2 ? rows[rows.length - 2].close : last.close;
    return { rows, price: last.close, prevClose: prior, change: last.close - prior, ratio: null, at: null, day: last.day, live: false, matched: true, round: null };
  }
  const out = rows.slice();
  let matched = true;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
  let day = last.day;
  if (out.length >= 2 && near(out[out.length - 2].close, live.prevClose)) {
    out[out.length - 1] = { day, close: live.price };
  } else if (near(last.close, live.prevClose) && live.day > last.day) {
    day = live.day;
    out.push({ day, close: live.price });
  } else {
    matched = false;
    out[out.length - 1] = { day, close: live.price };
  }
  return { rows: out, price: live.price, prevClose: live.prevClose, change: live.change, ratio: live.ratio, at: live.at, day, live: true, matched, round: live.round };
}
