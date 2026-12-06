import { NextResponse } from "next/server";
import { loadHoldings } from "@/lib/portfolio/compute";
import { currencyOf, done, guardApi, handle, num, readJson, text } from "@/lib/portfolio/api";
import { resolveSymbol } from "@/lib/portfolio/quotes";
import { InputError, mutate, newId, now } from "@/lib/portfolio/store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = await guardApi(request);
  if (denied) return denied;
  const { rows, summary } = await loadHoldings();
  return done({ holdings: rows, summary });
}

export async function POST(request: Request): Promise<NextResponse> {
  const denied = await guardApi(request);
  if (denied) return denied;
  return handle(async () => {
    const body = await readJson(request);
    const qty = num(body.qty, "수량", { positive: true })!;
    const avgPrice = num(body.avgPrice, "평균 매수가", { min: 0 })!;
    const resolved = await resolveSymbol(text(body.symbol, 40));
    if (!resolved) throw new InputError("시세를 찾지 못했습니다. 종목코드(예: 005930, AAPL)를 확인해 주세요.");
    const symbol = resolved.symbol;
    const currency = currencyOf(body.currency) ?? resolved.quote.currency;
    const name = text(body.name, 60) || resolved.quote.name;
    const created = await mutate((data) => {
      if (data.holdings.some((h) => h.symbol === symbol)) {
        throw new InputError("이미 보유 목록에 있는 종목입니다. 수정하거나 매수 기록을 추가해 주세요.");
      }
      const stamp = now();
      const holding = { id: newId(), symbol, name, qty, avgPrice, currency, createdAt: stamp, updatedAt: stamp };
      data.holdings.push(holding);
      return holding;
    });
    return done({ holding: created }, 201);
  });
}
