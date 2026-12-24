import type { Metadata } from "next";
import { PageHead } from "@/components/me/page-head";
import { AddTradeButton, TradeList } from "@/components/me/journal-client";
import { readPortfolio } from "@/lib/portfolio/store";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "매매 기록", robots: { index: false, follow: false } };

export default async function JournalPage({ searchParams }: { searchParams: Promise<{ symbol?: string }> }) {
  const { symbol } = await searchParams;
  const data = await readPortfolio();
  const trades = [...data.trades].sort((a, b) =>
    a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date),
  );
  return (
    <>
      <PageHead
        eyebrow="내 자산"
        title="매매 기록"
        action={<AddTradeButton prefillSymbol={symbol} held={data.holdings.map((h) => ({ symbol: h.symbol, name: h.name }))} />}
      />
      {trades.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-border px-5 py-12 text-center">
          <p className="text-base font-medium">아직 기록이 없어요</p>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            사고팔 때마다 가격과 이유를 남겨 보세요. 기록하면 보유 종목의 수량과 평균 매수가가 자동으로 계산돼요.
          </p>
          <div className="mt-5 flex justify-center">
            <AddTradeButton
              prefillSymbol={symbol}
              held={data.holdings.map((h) => ({ symbol: h.symbol, name: h.name }))}
              label="첫 매매 기록하기"
              className="inline-flex min-h-11 items-center gap-1 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground"
            />
          </div>
        </section>
      ) : (
        <TradeList
          rows={trades.map((t) => ({
            id: t.id,
            date: t.date,
            symbol: t.symbol,
            name: t.name,
            side: t.side,
            qty: t.qty,
            price: t.price,
            currency: t.currency,
            memo: t.memo,
            appliedToHoldings: t.appliedToHoldings,
            realizedPnl: t.realizedPnl,
          }))}
        />
      )}
    </>
  );
}
