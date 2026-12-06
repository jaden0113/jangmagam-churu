import { NextResponse } from "next/server";
import { done, fail, guardApi, handle, num, readJson, text } from "@/lib/portfolio/api";
import { InputError, mutate } from "@/lib/portfolio/store";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, ctx: Ctx): Promise<NextResponse> {
  const denied = await guardApi(request);
  if (denied) return denied;
  const { id } = await ctx.params;
  return handle(async () => {
    const body = await readJson(request);
    const item = await mutate((data) => {
      const row = data.watchlist.find((w) => w.id === id);
      if (!row) throw new InputError("종목을 찾지 못했습니다.");
      if ("targetBuy" in body) row.targetBuy = num(body.targetBuy, "목표 매수가", { min: 0, optional: true });
      if ("targetSell" in body) row.targetSell = num(body.targetSell, "목표 매도가", { min: 0, optional: true });
      if (body.name !== undefined) row.name = text(body.name, 60) || row.name;
      if (body.note !== undefined) row.note = text(body.note, 200);
      return row;
    });
    return done({ item });
  });
}

export async function DELETE(request: Request, ctx: Ctx): Promise<NextResponse> {
  const denied = await guardApi(request);
  if (denied) return denied;
  const { id } = await ctx.params;
  return handle(async () => {
    const removed = await mutate((data) => {
      const index = data.watchlist.findIndex((w) => w.id === id);
      if (index === -1) return false;
      data.watchlist.splice(index, 1);
      return true;
    });
    return removed ? done() : fail("종목을 찾지 못했습니다.", 404);
  });
}
