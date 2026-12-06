import type { Currency } from "../format";
import { getQuotes, getUsdKrw, type MarketQuote } from "./quotes";
import { readPortfolio, type Holding, type WatchItem } from "./store";

export type HoldingView = Holding & {
  quote: MarketQuote | null;
  price: number;
  priceMissing: boolean;
  value: number;
  cost: number;
  pnl: number;
  pnlPct: number;
  dayChange: number;
  dayChangePct: number;
  valueKrw: number;
  costKrw: number;
  pnlKrw: number;
  dayKrw: number;
  weight: number;
};

export type Summary = {
  fx: { rate: number; live: boolean };
  totalValueKrw: number;
  totalCostKrw: number;
  totalPnlKrw: number;
  totalPnlPct: number;
  dayKrw: number;
  dayPct: number;
  stale: boolean;
  missing: number;
};

export type WatchView = WatchItem & {
  quote: MarketQuote | null;
  hit: "buy" | "sell" | null;
  toBuyPct: number | null;
  toSellPct: number | null;
};

function toKrw(value: number, currency: Currency, rate: number) {
  return currency === "USD" ? value * rate : value;
}

export async function loadHoldings() {
  const data = await readPortfolio();
  const [quotes, fx] = await Promise.all([getQuotes(data.holdings.map((h) => h.symbol)), getUsdKrw()]);
  const rows: HoldingView[] = data.holdings.map((h) => {
    const quote = quotes.get(h.symbol.toUpperCase()) ?? null;
    const price = quote?.price ?? h.avgPrice;
    const prev = quote?.prevClose ?? price;
    const value = price * h.qty;
    const cost = h.avgPrice * h.qty;
    const pnl = value - cost;
    const dayChange = (price - prev) * h.qty;
    return {
      ...h,
      quote,
      price,
      priceMissing: !quote,
      value,
      cost,
      pnl,
      pnlPct: cost ? (pnl / cost) * 100 : 0,
      dayChange,
      dayChangePct: prev ? ((price - prev) / prev) * 100 : 0,
      valueKrw: toKrw(value, h.currency, fx.rate),
      costKrw: toKrw(cost, h.currency, fx.rate),
      pnlKrw: toKrw(pnl, h.currency, fx.rate),
      dayKrw: toKrw(dayChange, h.currency, fx.rate),
      weight: 0,
    };
  });
  const totalValueKrw = rows.reduce((sum, r) => sum + r.valueKrw, 0);
  for (const r of rows) r.weight = totalValueKrw ? (r.valueKrw / totalValueKrw) * 100 : 0;
  rows.sort((a, b) => b.valueKrw - a.valueKrw);
  const totalCostKrw = rows.reduce((sum, r) => sum + r.costKrw, 0);
  const dayKrw = rows.reduce((sum, r) => sum + r.dayKrw, 0);
  const summary: Summary = {
    fx,
    totalValueKrw,
    totalCostKrw,
    totalPnlKrw: totalValueKrw - totalCostKrw,
    totalPnlPct: totalCostKrw ? ((totalValueKrw - totalCostKrw) / totalCostKrw) * 100 : 0,
    dayKrw,
    dayPct: totalValueKrw - dayKrw ? (dayKrw / (totalValueKrw - dayKrw)) * 100 : 0,
    stale: rows.some((r) => r.quote?.stale),
    missing: rows.filter((r) => r.priceMissing).length,
  };
  return { rows, summary };
}

export async function loadWatchlist() {
  const data = await readPortfolio();
  const quotes = await getQuotes(data.watchlist.map((w) => w.symbol));
  const rows: WatchView[] = data.watchlist.map((w) => {
    const quote = quotes.get(w.symbol.toUpperCase()) ?? null;
    const price = quote?.price ?? null;
    let hit: WatchView["hit"] = null;
    if (price !== null) {
      if (w.targetBuy !== null && price <= w.targetBuy) hit = "buy";
      else if (w.targetSell !== null && price >= w.targetSell) hit = "sell";
    }
    return {
      ...w,
      quote,
      hit,
      toBuyPct: price !== null && w.targetBuy ? ((w.targetBuy - price) / price) * 100 : null,
      toSellPct: price !== null && w.targetSell ? ((w.targetSell - price) / price) * 100 : null,
    };
  });
  rows.sort((a, b) => Number(Boolean(b.hit)) - Number(Boolean(a.hit)));
  return rows;
}

export const PALETTE = ["#e3c27a", "#79a8ff", "#ff7b7b", "#5fd0a6", "#c49bff", "#ffa94d", "#4dd0e1", "#b0bec5"];
