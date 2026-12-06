import { NextResponse } from "next/server";
import { currencyOf, done, fail, guardApi, handle, num, readJson, text } from "@/lib/portfolio/api";
import { InputError, mutate, now } from "@/lib/portfolio/store";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, ctx: Ctx): Promise<NextResponse> {
  const denied = await guardApi(request);
  if (denied) return denied;
  const { id } = await ctx.params;
  return handle(async () => {
    const body = await readJson(request);
    const updated = await mutate((data) => {
      const holding = data.holdings.find((h) => h.id === id);
      if (!holding) throw new InputError("종목을 찾지 못했습니다.");
      if (body.qty !== undefined) holding.qty = num(body.qty, "수량", { positive: true })!;
      if (body.avgPrice !== undefined) holding.avgPrice = num(body.avgPrice, "평균 매수가", { min: 0 })!;
      if (body.name !== undefined) holding.name = text(body.name, 60) || holding.name;
      const currency = currencyOf(body.currency);
      if (currency) holding.currency = currency;
      holding.updatedAt = now();
      return holding;
    });
    return done({ holding: updated });
  });
}

export async function DELETE(request: Request, ctx: Ctx): Promise<NextResponse> {
  const denied = await guardApi(request);
  if (denied) return denied;
  const { id } = await ctx.params;
  return handle(async () => {
    const removed = await mutate((data) => {
      const index = data.holdings.findIndex((h) => h.id === id);
      if (index === -1) return false;
      data.holdings.splice(index, 1);
      return true;
    });
    return removed ? done() : fail("종목을 찾지 못했습니다.", 404);
  });
}
