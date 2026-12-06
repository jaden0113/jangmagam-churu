import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { dataRoot } from "../paths";
import type { Currency } from "../format";

export type Holding = {
  id: string;
  symbol: string;
  name: string;
  qty: number;
  avgPrice: number;
  currency: Currency;
  createdAt: string;
  updatedAt: string;
};

export type WatchItem = {
  id: string;
  symbol: string;
  name: string;
  currency: Currency;
  targetBuy: number | null;
  targetSell: number | null;
  note: string;
  createdAt: string;
};

export type Trade = {
  id: string;
  date: string;
  symbol: string;
  name: string;
  side: "buy" | "sell";
  qty: number;
  price: number;
  currency: Currency;
  memo: string;
  appliedToHoldings: boolean;
  realizedPnl: number | null;
  createdAt: string;
};

export type PortfolioFile = {
  version: 1;
  holdings: Holding[];
  watchlist: WatchItem[];
  trades: Trade[];
};

const EMPTY: PortfolioFile = { version: 1, holdings: [], watchlist: [], trades: [] };

function file() {
  return path.join(dataRoot(), "portfolio", "portfolio.json");
}

const lockState = globalThis as typeof globalThis & { __magamPortfolioLock?: Promise<unknown> };

export async function readPortfolio(): Promise<PortfolioFile> {
  try {
    const raw = await readFile(file(), "utf8");
    const parsed = JSON.parse(raw) as Partial<PortfolioFile>;
    return {
      version: 1,
      holdings: parsed.holdings ?? [],
      watchlist: parsed.watchlist ?? [],
      trades: parsed.trades ?? [],
    };
  } catch {
    return structuredClone(EMPTY);
  }
}

async function writePortfolio(data: PortfolioFile) {
  const target = file();
  await mkdir(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(data, null, 2) + "\n", "utf8");
  await rename(temp, target);
}

/** Serialize read-modify-write so two taps cannot clobber each other. */
export async function mutate<T>(fn: (data: PortfolioFile) => T | Promise<T>): Promise<T> {
  const previous = lockState.__magamPortfolioLock ?? Promise.resolve();
  const run = previous.then(async () => {
    const data = await readPortfolio();
    const result = await fn(data);
    await writePortfolio(data);
    return result;
  });
  lockState.__magamPortfolioLock = run.catch(() => undefined);
  return run;
}

export class InputError extends Error {}

export function now() {
  return new Date().toISOString();
}

export function newId() {
  return randomUUID();
}

function round(value: number, digits = 6) {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

/** Apply a trade to holdings. Buy re-averages the cost; sell keeps the average and books realized P&L. */
export function applyTrade(
  data: PortfolioFile,
  trade: { symbol: string; name: string; side: "buy" | "sell"; qty: number; price: number; currency: Currency },
): { realizedPnl: number | null } {
  const index = data.holdings.findIndex((h) => h.symbol === trade.symbol);
  const stamp = now();
  if (trade.side === "buy") {
    if (index === -1) {
      data.holdings.push({
        id: newId(),
        symbol: trade.symbol,
        name: trade.name,
        qty: round(trade.qty),
        avgPrice: round(trade.price),
        currency: trade.currency,
        createdAt: stamp,
        updatedAt: stamp,
      });
    } else {
      const h = data.holdings[index];
      const qty = h.qty + trade.qty;
      h.avgPrice = round((h.qty * h.avgPrice + trade.qty * trade.price) / qty);
      h.qty = round(qty);
      h.updatedAt = stamp;
    }
    return { realizedPnl: null };
  }
  if (index === -1) throw new InputError("보유하지 않은 종목은 매도로 반영할 수 없습니다.");
  const h = data.holdings[index];
  if (trade.qty > h.qty + 1e-9) {
    throw new InputError(`보유 수량(${h.qty})보다 많이 팔 수 없습니다.`);
  }
  const realized = round((trade.price - h.avgPrice) * trade.qty, 4);
  h.qty = round(h.qty - trade.qty);
  h.updatedAt = stamp;
  if (h.qty <= 1e-9) data.holdings.splice(index, 1);
  return { realizedPnl: realized };
}
