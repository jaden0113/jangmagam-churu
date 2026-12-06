import type { Metadata } from "next";
import { AutoRefresh } from "@/components/me/auto-refresh";
import { PageHead } from "@/components/me/page-head";
import { AddWatchButton, WatchList } from "@/components/me/watchlist-client";
import { loadWatchlist } from "@/lib/portfolio/compute";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "관심 종목", robots: { index: false, follow: false } };

export default async function WatchlistPage() {
  const rows = await loadWatchlist();
  const hits = rows.filter((r) => r.hit).length;
  return (
    <>
      <AutoRefresh />
      <PageHead eyebrow={hits ? `목표가 도달 ${hits}종목` : "내 투자"} title="관심 종목" action={<AddWatchButton />} />
      {rows.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-border px-5 py-12 text-center">
          <p className="text-base font-medium">관심 종목이 비어 있어요</p>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            사고 싶은 종목과 목표 매수가를 적어 두면,
            <br />
            그 가격에 닿았을 때 이 화면과 홈에서 강조해 드려요.
          </p>
        </section>
      ) : (
        <WatchList
          rows={rows.map((r) => ({
            id: r.id,
            symbol: r.symbol,
            name: r.name,
            currency: r.currency,
            targetBuy: r.targetBuy,
            targetSell: r.targetSell,
            note: r.note,
            price: r.quote?.price ?? null,
            changePct: r.quote?.changePct ?? null,
            stale: r.quote?.stale ?? false,
            hit: r.hit,
            toBuyPct: r.toBuyPct,
            toSellPct: r.toSellPct,
          }))}
        />
      )}
    </>
  );
}
