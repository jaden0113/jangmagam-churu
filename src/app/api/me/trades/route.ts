import { NextResponse } from "next/server";
import { currencyOf, done, guardApi, handle, num, readJson, text } from "@/lib/portfolio/api";
import { resolveSymbol } from "@/lib/portfolio/quotes";
import { applyTrade, InputError, mutate, newId, now, readPortfolio, type Trade } from "@/lib/portfolio/store";
import { isDate } from "@/lib/paths";
import { resolveAlias } from "@/lib/portfolio/names";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = await guardApi(request);
  if (denied) return denied;
  const data = await readPortfolio();
  const trades = [...data.trades].sort((a, b) => (a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date)));
  return done({ trades });
}

export async function POST(request: Request): Promise<NextResponse> {
  const denied = await guardApi(request);
  if (denied) return denied;
  return handle(async () => {
    const body = await readJson(request);
    const date = text(body.date, 10);
    if (!isDate(date)) throw new InputError("날짜를 YYYY-MM-DD 형식으로 입력해 주세요.");
    const side = body.side === "sell" ? "sell" : body.side === "buy" ? "buy" : null;
    if (!side) throw new InputError("매수인지 매도인지 골라 주세요.");
    const qty = num(body.qty, "수량", { positive: true })!;
    const price = num(body.price, "체결가", { min: 0 })!;
    const rawSymbol = text(body.symbol, 40);
    const apply = body.apply !== false;

    // Prefer a symbol already held, so a code like 005930 maps to the exact stored symbol.
    const current = await readPortfolio();
    const typed = resolveAlias(rawSymbol).toUpperCase();
    const held = current.holdings.find((h) => h.symbol === typed || h.symbol.replace(/\.(KS|KQ)$/, "") === typed);
    let symbol: string;
    let name: string;
    let currency: "KRW" | "USD";
    if (held) {
      symbol = held.symbol;
      name = held.name;
      currency = held.currency;
    } else {
      const resolved = await resolveSymbol(rawSymbol);
      if (!resolved) throw new InputError("시세를 찾지 못했습니다. 종목코드(예: 005930, AAPL)를 확인해 주세요.");
      symbol = resolved.symbol;
      name = resolved.quote.name;
      currency = currencyOf(body.currency) ?? resolved.quote.currency;
    }

    const trade = await mutate((data) => {
      let realizedPnl: number | null = null;
      if (apply) realizedPnl = applyTrade(data, { symbol, name, side, qty, price, currency }).realizedPnl;
      const row: Trade = {
        id: newId(),
        date,
        symbol,
        name,
        side,
        qty,
        price,
        currency,
        memo: text(body.memo, 1000),
        appliedToHoldings: apply,
        realizedPnl,
        createdAt: now(),
      };
      data.trades.push(row);
      return row;
    });
    return done({ trade }, 201);
  });
}
