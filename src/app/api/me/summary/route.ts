import { loadHoldings, loadWatchlist } from "@/lib/portfolio/compute";
import { done, guardApi } from "@/lib/portfolio/api";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = await guardApi(request);
  if (denied) return denied;
  const [{ rows, summary }, watchlist] = await Promise.all([loadHoldings(), loadWatchlist()]);
  return done({ summary, holdings: rows, alerts: watchlist.filter((w) => w.hit) });
}
