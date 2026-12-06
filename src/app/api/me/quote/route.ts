import { done, fail, guardApi } from "@/lib/portfolio/api";
import { resolveSymbol } from "@/lib/portfolio/quotes";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = await guardApi(request);
  if (denied) return denied;
  const symbol = new URL(request.url).searchParams.get("symbol") || "";
  const resolved = await resolveSymbol(symbol);
  if (!resolved) return fail("시세를 찾지 못했습니다.", 404);
  return done({ symbol: resolved.symbol, quote: resolved.quote });
}
