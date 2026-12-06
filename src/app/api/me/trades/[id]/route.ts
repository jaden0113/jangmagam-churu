import { NextResponse } from "next/server";
import { done, fail, guardApi, handle, readJson, text } from "@/lib/portfolio/api";
import { InputError, mutate } from "@/lib/portfolio/store";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, ctx: Ctx): Promise<NextResponse> {
  const denied = await guardApi(request);
  if (denied) return denied;
  const { id } = await ctx.params;
  return handle(async () => {
    const body = await readJson(request);
    const trade = await mutate((data) => {
      const row = data.trades.find((t) => t.id === id);
      if (!row) throw new InputError("기록을 찾지 못했습니다.");
      if (body.memo !== undefined) row.memo = text(body.memo, 1000);
      return row;
    });
    return done({ trade });
  });
}

/** Deleting a journal entry never changes holdings. */
export async function DELETE(request: Request, ctx: Ctx): Promise<NextResponse> {
  const denied = await guardApi(request);
  if (denied) return denied;
  const { id } = await ctx.params;
  return handle(async () => {
    const removed = await mutate((data) => {
      const index = data.trades.findIndex((t) => t.id === id);
      if (index === -1) return false;
      data.trades.splice(index, 1);
      return true;
    });
    return removed ? done() : fail("기록을 찾지 못했습니다.", 404);
  });
}
