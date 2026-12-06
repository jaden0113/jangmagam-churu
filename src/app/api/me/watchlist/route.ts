import { NextResponse } from "next/server";
import { loadWatchlist } from "@/lib/portfolio/compute";
import { currencyOf, done, guardApi, handle, num, readJson, text } from "@/lib/portfolio/api";
import { resolveSymbol } from "@/lib/portfolio/quotes";
import { InputError, mutate, newId, now } from "@/lib/portfolio/store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = await guardApi(request);
  if (denied) return denied;
  return done({ watchlist: await loadWatchlist() });
}

export async function POST(request: Request): Promise<NextResponse> {
  const denied = await guardApi(request);
  if (denied) return denied;
  return handle(async () => {
    const body = await readJson(request);
    const targetBuy = num(body.targetBuy, "목표 매수가", { min: 0, optional: true });
    const targetSell = num(body.targetSell, "목표 매도가", { min: 0, optional: true });
    const resolved = await resolveSymbol(text(body.symbol, 40));
    if (!resolved) throw new InputError("시세를 찾지 못했습니다. 종목코드(예: 005930, AAPL)를 확인해 주세요.");
    const symbol = resolved.symbol;
    const item = await mutate((data) => {
      if (data.watchlist.some((w) => w.symbol === symbol)) throw new InputError("이미 관심 목록에 있는 종목입니다.");
      const row = {
        id: newId(),
        symbol,
        name: text(body.name, 60) || resolved.quote.name,
        currency: currencyOf(body.currency) ?? resolved.quote.currency,
        targetBuy,
        targetSell,
        note: text(body.note, 200),
        createdAt: now(),
      };
      data.watchlist.push(row);
      return row;
    });
    return done({ item }, 201);
  });
}
