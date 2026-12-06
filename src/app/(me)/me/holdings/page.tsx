import type { Metadata } from "next";
import { AllocationDonut } from "@/components/me/allocation";
import { AutoRefresh } from "@/components/me/auto-refresh";
import { AddHoldingButton, HoldingList } from "@/components/me/holdings-client";
import { PageHead } from "@/components/me/page-head";
import { fmtKrw, fmtNum, fmtPct, fmtSignedKrw, tone } from "@/lib/format";
import { loadHoldings } from "@/lib/portfolio/compute";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "보유 종목", robots: { index: false, follow: false } };

export default async function HoldingsPage() {
  const { rows, summary } = await loadHoldings();
  return (
    <>
      <AutoRefresh />
      <PageHead eyebrow="내 자산" title="보유 종목" action={<AddHoldingButton />} />
      {rows.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-border px-5 py-12 text-center">
          <p className="text-base font-medium">아직 보유 종목이 없어요</p>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            오른쪽 위 <b>추가</b>를 눌러 종목코드, 수량, 평균 매수가를 넣어 보세요.
            <br />
            삼성전자는 <b>005930</b>, 애플은 <b>AAPL</b>이에요.
          </p>
        </section>
      ) : (
        <>
          <section className="rounded-2xl border border-border bg-card px-4 py-5">
            <p className="text-xs text-muted-foreground">총 평가금액</p>
            <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight">{fmtKrw(summary.totalValueKrw)}</p>
            <p className={`mt-1 text-sm font-medium tabular-nums ${tone(summary.totalPnlKrw)}`}>
              {fmtSignedKrw(summary.totalPnlKrw)} ({fmtPct(summary.totalPnlPct)})
            </p>
            <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-border/70 pt-4 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">투자 원금</dt>
                <dd className="tabular-nums">{fmtKrw(summary.totalCostKrw)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">오늘 변동</dt>
                <dd className={`tabular-nums ${tone(summary.dayKrw)}`}>
                  {fmtSignedKrw(summary.dayKrw)} ({fmtPct(summary.dayPct)})
                </dd>
              </div>
            </dl>
            <p className="mt-3 text-[11px] leading-4 text-muted-foreground">
              달러 종목은 지금 환율 {fmtNum(summary.fx.rate, 2)}원{summary.fx.live ? "" : "(임시값)"}으로 바꿔 더했어요.
              {summary.stale ? " 일부 시세는 잠시 이전 값이에요." : ""}
              {summary.missing ? ` ${summary.missing}종목은 시세를 못 가져와 평단으로 계산했어요.` : ""}
            </p>
          </section>

          <section className="mt-4 rounded-2xl border border-border bg-card px-4 py-5">
            <h2 className="mb-4 text-sm font-medium">종목별 비중</h2>
            <AllocationDonut slices={rows.map((r) => ({ label: r.name, weight: r.weight }))} />
          </section>

          <div className="mt-4">
            <HoldingList
              rows={rows.map((r) => ({
                id: r.id,
                symbol: r.symbol,
                name: r.name,
                qty: r.qty,
                avgPrice: r.avgPrice,
                currency: r.currency,
                price: r.price,
                priceMissing: r.priceMissing,
                dayChangePct: r.dayChangePct,
                value: r.value,
                pnl: r.pnl,
                pnlPct: r.pnlPct,
                valueKrw: r.valueKrw,
                pnlKrw: r.pnlKrw,
                weight: r.weight,
              }))}
            />
          </div>
        </>
      )}
      <p className="mt-6 text-[11px] leading-4 text-muted-foreground">
        시세는 한국 종목은 네이버 금융(KRX), 그 외는 Yahoo Finance 기준이고 몇 분 지연될 수 있어요. 투자 판단은 본인 책임이에요.
      </p>
    </>
  );
}
