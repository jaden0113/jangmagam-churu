"use client";

import { useState, type CSSProperties } from "react";
import type { UsSectorCount, UsSectorEtfRow, UsSectorsData, UsStockRow } from "@/lib/us-sectors/types";
import { countSectors, divergingBars, fmtKrwBig, fmtUsd, fmtUsdBig, fmtUsPct, intradayNote, isEtfOrLeverage, kstStamp, legendText, sectorColor, splitColumns } from "@/lib/us-sectors/format";
import { tone } from "@/lib/format";

const MISSING = "데이터 없음";
function chipStyle(sector: string): CSSProperties {
  const c = sectorColor(sector);
  return {
    backgroundColor: `color-mix(in srgb, ${c} 26%, transparent)`,
    boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${c} 48%, transparent)`,
  };
}

/** 섹터 색 칩. 안의 글자는 기본 글자색(다크·밝게 모두 AA 대비). 넘치면 칩 안에서만 말줄임(ETF 는 짧은 한글 이름이라 보통 넘치지 않는다). */
function SectorChip({ sector, children, className = "" }: { sector: string; children: React.ReactNode; className?: string }) {
  return (
    <span className={`inline-block max-w-full truncate rounded-md px-1.5 align-middle text-foreground ${className}`} style={chipStyle(sector)}>
      {children}
    </span>
  );
}

function SectorBar({ counts, total }: { counts: UsSectorCount[]; total: number }) {
  if (!total) return null;
  return (
    <div className="mt-3">
      <div className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full" role="img" aria-label={`섹터 비중: ${legendText(counts)}`}>
        {counts.map((c) => (
          <span key={c.sector} className="h-full first:rounded-l-full last:rounded-r-full" style={{ flex: `${c.count} 1 0`, backgroundColor: sectorColor(c.sector) }} />
        ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground" data-testid="sector-legend">
        {counts.map((c) => (
          <li key={c.sector} className="flex items-center gap-1 whitespace-nowrap">
            <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: sectorColor(c.sector) }} aria-hidden />
            <span>
              {c.sector} <span className="font-semibold tabular-nums text-foreground">{c.count}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function BlockHead({ id, title, basis }: { id: string; title: string; basis: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
      <h2 id={id} className="font-serif text-xl font-bold leading-snug">
        {title}
      </h2>
      <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">{basis}</span>
    </div>
  );
}

function Empty() {
  return <p className="py-6 text-center text-sm text-muted-foreground">{MISSING}</p>;
}

function turnoverText(row: UsStockRow) {
  return row.valueKrw !== null && row.valueKrw !== undefined ? fmtKrwBig(row.valueKrw) : fmtUsdBig(row.valueUsd);
}

function ValueCell({ row }: { row: UsStockRow }) {
  return (
    <li className="flex items-start gap-1 py-2" data-symbol={row.symbol}>
      <span className="w-4 shrink-0 pt-0.5 text-center text-[13px] font-semibold tabular-nums text-muted-foreground">{row.rank}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1">
          <div className="min-w-0 flex-1">
            <SectorChip sector={row.sector} className="px-0.5! text-[11.5px] font-semibold leading-6">
              {row.name}
            </SectorChip>
          </div>
          <span className={`shrink-0 text-[12.5px] font-semibold tabular-nums ${tone(row.changePct)}`}>{fmtUsPct(row.changePct)}</span>
        </div>
        <p className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-1 break-keep text-[10.5px] leading-4 text-muted-foreground">
          <span className="min-w-0">
            {row.symbol} · {row.sector}
          </span>
          <span className="shrink-0 font-semibold tabular-nums text-foreground">{turnoverText(row)}</span>
        </p>
      </div>
    </li>
  );
}

function GainerRow({ row }: { row: UsStockRow }) {
  return (
    <li className="flex items-center gap-2 py-2.5" data-symbol={row.symbol}>
      <span className="w-5 shrink-0 text-center text-sm font-semibold tabular-nums text-muted-foreground">{row.rank}</span>
      <div className="min-w-0 flex-1">
        {/* 이름은 한 줄로 두고 넘치면 말줄임. 티커는 줄이지 않고 옆에 둔다. */}
        <p className="flex min-w-0 items-baseline gap-1 text-[15px] font-semibold leading-5" title={row.nameEn && row.nameEn !== row.name ? row.nameEn : undefined}>
          <span className="min-w-0 truncate">{row.name}</span>
          <span className="shrink-0 text-xs font-normal text-muted-foreground">{row.symbol}</span>
        </p>
        <p className="mt-1 flex min-w-0 items-center gap-1.5">
          <SectorChip sector={row.sector} className="text-[11.5px] leading-5">
            {row.sector}
          </SectorChip>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{fmtUsd(row.close)}</span>
        </p>
      </div>
      <div className="shrink-0 text-right">
        <p className={`text-base font-semibold tabular-nums ${tone(row.changePct)}`}>{fmtUsPct(row.changePct)}</p>
        <p className="text-sm font-semibold tabular-nums">{fmtKrwBig(row.valueKrw)}</p>
      </div>
    </li>
  );
}

function RankBadge({ rank }: { rank: number }) {
  return (
    <span className="flex size-[1.125rem] shrink-0 items-center justify-center rounded-full bg-up text-[10.5px] font-bold leading-none text-white" aria-label={`${rank}위`}>
      {rank}
    </span>
  );
}

function SectorEtfRows({ items }: { items: UsSectorEtfRow[] }) {
  const { zero, bars } = divergingBars(items.map((i) => i.changePct));
  return (
    <ol className="mt-3 space-y-0.5">
      {items.map((row, i) => {
        const bar = bars[i];
        return (
          <li key={row.symbol} className="grid grid-cols-[8.5rem_minmax(0,1fr)_3.75rem] items-center gap-2 py-1.5" data-symbol={row.symbol}>
            <div className="flex min-w-0 flex-wrap items-center gap-x-1.5">
              {row.rank <= 3 ? <RankBadge rank={row.rank} /> : null}
              <span className="whitespace-nowrap text-[14px] font-semibold">{row.name}</span>
              <span className="text-[11px] text-muted-foreground">{row.symbol}</span>
            </div>
            <div className="relative h-2.5 rounded-full bg-muted" aria-hidden>
              {zero > 0 ? <span className="absolute inset-y-[-2px] w-px bg-border" style={{ left: `${zero * 100}%` }} /> : null}
              {bar.width > 0 ? (
                <span
                  className={`absolute inset-y-0 rounded-full ${bar.up ? "bg-up" : "bg-down"}`}
                  style={{ left: `${bar.left * 100}%`, width: `max(3px, ${bar.width * 100}%)` }}
                />
              ) : null}
            </div>
            <span className={`text-right text-sm font-semibold tabular-nums ${tone(row.changePct)}`}>{fmtUsPct(row.changePct, 2)}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function UsSectorsView({ data }: { data: UsSectorsData | null }) {
  const [hideEtf, setHideEtf] = useState(false);
  const valueAll = data?.valueTop?.items ?? [];
  const gainerAll = data?.gainers?.items ?? [];
  const valueItems = hideEtf ? valueAll.filter((row) => !isEtfOrLeverage(row)) : valueAll;
  const gainerItems = hideEtf ? gainerAll.filter((row) => !isEtfOrLeverage(row)) : gainerAll;
  if (!data) {
    return (
      <section className="mt-4 rounded-2xl border border-border bg-card px-4 py-8 text-center">
        <p className="text-base font-semibold">{MISSING}</p>
        <p className="mt-2 text-sm leading-6 text-muted-foreground break-keep">미국장 자료는 미국 정규장이 끝난 뒤 매일 07:00(KST)쯤 만들어져요. 휴장일에는 새 자료가 없어요.</p>
      </section>
    );
  }
  const etfItems = data.sectorEtfs?.items ?? [];
  const valueCounts = countSectors(valueItems);
  const gainerCounts = countSectors(gainerItems);
  const [left, right] = splitColumns(valueItems);
  const missingFlag = [...valueAll, ...gainerAll].some((row) => typeof row.isEtf !== "boolean");
  const status = data.kind === "intraday" ? "장중" : data.status || "미국장 마감";
  const fx = data.fx;
  const intradayNoteText = intradayNote(data);

  return (
    <>
      <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span className="rounded-full border border-up/60 px-2 py-0.5 font-semibold text-up">{status}</span>
        <span className="tabular-nums text-muted-foreground">{kstStamp(data.asOf)} 기준(KST)</span>
        {data.earlyClose ? <span className="text-muted-foreground">· 조기 폐장({data.earlyClose})</span> : null}
      </div>
      {intradayNoteText ? (
        <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground" data-testid="intraday-note">
          * {intradayNoteText}
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-pressed={hideEtf}
          onClick={() => setHideEtf((v) => !v)}
          className={`min-h-11 rounded-full border px-3.5 text-sm ${hideEtf ? "border-gold bg-gold/15 font-semibold text-gold" : "border-border text-muted-foreground"}`}
        >
          ETF·레버리지 제외
        </button>
        <p className="text-[11px] leading-4 text-muted-foreground">
          {missingFlag ? "이름·티커 패턴으로 ETF·레버리지를 가립니다. " : "ETF 구분과 이름·티커 패턴을 함께 적용합니다. "}
          거래대금 {valueAll.length}개 중 {valueItems.length}개 표시 · 등락률 {gainerAll.length}개 중 {gainerItems.length}개 표시
        </p>
      </div>

      <section className="mt-3 scroll-mt-4 rounded-2xl border border-border bg-card px-1.5 py-3.5" aria-labelledby="us-value">
        <div className="px-1">
          <BlockHead id="us-value" title="거래대금 상위 Top 20" basis={data.valueTop?.basis || "거래대금 기준"} />
          <p className="mt-1 text-right text-[11px] leading-4 text-muted-foreground">거래대금</p>
          <SectorBar counts={valueCounts} total={valueItems.length} />
        </div>
        {valueItems.length ? (
          <div className="mt-2 grid grid-cols-2 gap-x-1">
            {[left, right].map((col, i) => (
              <ol key={i} className="min-w-0 divide-y divide-border/70">
                {col.map((row) => (
                  <ValueCell key={row.symbol} row={row} />
                ))}
              </ol>
            ))}
          </div>
        ) : (
          <Empty />
        )}
      </section>

      <section className="mt-4 scroll-mt-4 rounded-2xl border border-border bg-card px-3 py-3.5" aria-labelledby="us-gainers">
        <BlockHead id="us-gainers" title="등락률 상위" basis={data.gainers?.basis || "거래대금 $50M 이상"} />
        <SectorBar counts={gainerCounts} total={gainerItems.length} />
        {gainerItems.length ? (
          <>
            <p className="mt-3 flex justify-end text-right text-[11px] leading-4 text-muted-foreground">
              등락률
              <br />
              거래대금
            </p>
            <ol className="divide-y divide-border/70">
              {gainerItems.map((row) => (
                <GainerRow key={row.symbol} row={row} />
              ))}
            </ol>
          </>
        ) : (
          <Empty />
        )}
      </section>

      <section className="mt-4 scroll-mt-4 rounded-2xl border border-border bg-card px-3 py-3.5" aria-labelledby="us-etf">
        <BlockHead id="us-etf" title="섹터 등락" basis={data.sectorEtfs?.basis || "섹터 ETF 등락률"} />
        {etfItems.length ? <SectorEtfRows items={etfItems} /> : <Empty />}
      </section>

      <p className="mt-4 text-[11px] leading-5 text-muted-foreground break-keep">
        Yahoo Finance 일봉으로 직접 계산했어요(거래대금 = 종가 × 거래량, 등락률 = 직전 거래일 종가 대비). 대상은 S&amp;P 500·나스닥 100·주요 ETF와 레버리지 ETF{" "}
        {data.universe.total}종목 중 받은 {data.universe.received}종목이에요.
        {fx ? ` 원화 거래대금은 원/달러 ${fx.rate.toLocaleString("ko-KR", { maximumFractionDigits: 2 })}원(하나은행 고시${fx.source === "brief" ? `, ${fx.date.slice(5).replace("-", "/")} 브리핑` : ""}${fx.provisional ? " · 잠정" : ""})으로 바꿨어요.` : " 원/달러를 받지 못해 원화 거래대금은 비워 뒀어요."}
        {" "}미국장 마감 기준 하루 한 번 갱신돼요. 투자 판단의 책임은 본인에게 있어요.
      </p>
    </>
  );
}
