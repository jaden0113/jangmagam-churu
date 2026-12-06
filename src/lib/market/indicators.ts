// 일봉 기술적 지표. 외부 의존성 없이 순수 계산만 합니다(테스트: scripts/test-market.ts).

export type Bar = { t: number; o: number | null; h: number; l: number; c: number; v: number | null };

export type Indicators = {
  price: number;
  ma5: number | null;
  ma20: number | null;
  ma60: number | null;
  rsi14: number | null;
  bbUpper: number | null;
  bbMid: number | null;
  bbLower: number | null;
  /** 볼린저 %B: 0=하단, 1=상단 */
  pctB: number | null;
  atr14: number | null;
  prevHigh: number | null;
  prevLow: number | null;
  prevClose: number | null;
  pivot: number | null;
  r1: number | null;
  r2: number | null;
  s1: number | null;
  s2: number | null;
  volume: number | null;
  avgVolume20: number | null;
  /** 최근 20거래일 최고가 */
  high20: number | null;
  /** 오늘(진행 중 포함) 거래량 / 직전 20일 평균 */
  volRatio: number | null;
  /** 계산에 쓴 일봉 수 */
  bars: number;
};

export function sma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i += 1) sum += values[i];
  return sum / period;
}

/** Wilder RSI. 값이 period+1개 미만이면 null. */
export function rsi(values: number[], period = 14): number | null {
  if (values.length < period + 1) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i += 1) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;
  for (let i = period + 1; i < values.length; i += 1) {
    const d = values[i] - values[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
  }
  if (loss === 0) return gain === 0 ? 50 : 100;
  return 100 - 100 / (1 + gain / loss);
}

export function bollinger(values: number[], period = 20, k = 2) {
  if (values.length < period) return null;
  const slice = values.slice(-period);
  const mean = slice.reduce((a, b) => a + b, 0) / period;
  const variance = slice.reduce((a, b) => a + (b - mean) ** 2, 0) / period;
  const sd = Math.sqrt(variance);
  return { mid: mean, upper: mean + k * sd, lower: mean - k * sd };
}

export function atr(bars: Bar[], period = 14): number | null {
  if (bars.length < period + 1) return null;
  const trs: number[] = [];
  for (let i = 1; i < bars.length; i += 1) {
    const prev = bars[i - 1].c;
    trs.push(Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - prev), Math.abs(bars[i].l - prev)));
  }
  let value = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trs.length; i += 1) value = (value * (period - 1) + trs[i]) / period;
  return value;
}

export function pivots(high: number, low: number, close: number) {
  const pivot = (high + low + close) / 3;
  return {
    pivot,
    r1: 2 * pivot - low,
    s1: 2 * pivot - high,
    r2: pivot + (high - low),
    s2: pivot - (high - low),
  };
}

/**
 * bars: 오래된 것 → 최신. 마지막 봉이 '오늘'이면 todayBar=true (진행 중일 수 있음).
 * livePrice가 있으면 오늘 종가 대신 현재가로 계산합니다.
 */
export function computeIndicators(bars: Bar[], livePrice: number | null, todayBar: boolean): Indicators | null {
  const clean = bars.filter((b) => Number.isFinite(b.c) && Number.isFinite(b.h) && Number.isFinite(b.l));
  if (clean.length < 2) return null;
  const work = clean.map((b) => ({ ...b }));
  const last = work[work.length - 1];
  const price = livePrice ?? last.c;
  if (todayBar) {
    last.c = price;
    last.h = Math.max(last.h, price);
    last.l = Math.min(last.l, price);
  } else if (livePrice !== null && livePrice !== last.c) {
    // 마지막 봉이 이미 지난 거래일이면 현재가를 새 봉으로 붙이지 않고 그 봉을 현재가로 본다.
    last.c = livePrice;
  }
  const closes = work.map((b) => b.c);
  const prevBar = todayBar ? work[work.length - 2] : work[work.length - 1];
  const bb = bollinger(closes, 20, 2);
  const piv = prevBar ? pivots(prevBar.h, prevBar.l, prevBar.c) : null;
  const volumes = work.map((b) => b.v);
  const volToday = todayBar ? volumes[volumes.length - 1] : null;
  const volBase = (todayBar ? volumes.slice(0, -1) : volumes).filter((v): v is number => typeof v === "number" && v > 0).slice(-20);
  const avgVol = volBase.length >= 5 ? volBase.reduce((a, b) => a + b, 0) / volBase.length : null;
  const volume = todayBar ? volToday : volumes[volumes.length - 1];
  const ref = todayBar ? volToday : volumes[volumes.length - 1];
  return {
    price,
    ma5: sma(closes, 5),
    ma20: sma(closes, 20),
    ma60: sma(closes, 60),
    rsi14: rsi(closes, 14),
    bbUpper: bb?.upper ?? null,
    bbMid: bb?.mid ?? null,
    bbLower: bb?.lower ?? null,
    pctB: bb && bb.upper > bb.lower ? (price - bb.lower) / (bb.upper - bb.lower) : null,
    atr14: atr(work, 14),
    prevHigh: prevBar?.h ?? null,
    prevLow: prevBar?.l ?? null,
    prevClose: prevBar?.c ?? null,
    pivot: piv?.pivot ?? null,
    r1: piv?.r1 ?? null,
    r2: piv?.r2 ?? null,
    s1: piv?.s1 ?? null,
    s2: piv?.s2 ?? null,
    high20: work.length >= 20 ? Math.max(...work.slice(-20).map((b) => b.h)) : null,
    volume: volume ?? null,
    avgVolume20: avgVol,
    volRatio: avgVol && ref ? ref / avgVol : null,
    bars: work.length,
  };
}
