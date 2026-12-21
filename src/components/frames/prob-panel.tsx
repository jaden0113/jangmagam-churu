"use client";

import { useState } from "react";
import type { VolRow } from "@/lib/market/future-data";
import { fmtNum } from "@/lib/format";

const KIND_LABEL: Record<string, string> = { index: "지수·환율", fx: "지수·환율", stock: "종목", sector: "섹터" };
const FILTERS = [
  { key: "all", label: "전체" },
  { key: "index", label: "지수·환율" },
  { key: "stock", label: "종목" },
  { key: "sector", label: "섹터" },
] as const;

function Bar({ above, below }: { above: number; below: number }) {
  const total = Math.max(above + below, 1);
  return (
    <div className="mt-1.5 flex h-2 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
      <div className="bg-down" style={{ width: `${(below / total) * 100}%` }} />
      <div className="bg-up" style={{ width: `${(above / total) * 100}%` }} />
    </div>
  );
}

function signed(v: number) {
  return `${v > 0 ? "+" : ""}${fmtNum(v, 1)}%`;
}

/** 변동성 기반 1일·5일 상·하방 확률. 행을 누르면 산출 근거(표본 수·방법)가 펼쳐진다. */
export function ProbPanel({ rows }: { rows: VolRow[] }) {
  const [h, setH] = useState<"h1" | "h5">("h1");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("all");
  const [open, setOpen] = useState<string | null>(null);
  const shown = rows.filter((r) => (filter === "all" ? true : filter === "index" ? r.kind === "index" || r.kind === "fx" : r.kind === filter));
  return (
    <div>
      <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-muted p-1" role="tablist" aria-label="기간">
        {(["h1", "h5"] as const).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={h === key}
            onClick={() => setH(key)}
            className={`min-h-11 rounded-xl text-[0.9375rem] font-semibold ${h === key ? "bg-card text-gold shadow-sm ring-1 ring-gold/60" : "text-muted-foreground"}`}
          >
            {key === "h1" ? "내일(1거래일)" : "앞으로 5거래일"}
          </button>
        ))}
      </div>
      <div className="-mx-1 mt-2.5 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={`min-h-9 shrink-0 rounded-full border px-3.5 text-sm ${filter === f.key ? "border-gold bg-gold/15 font-semibold text-gold" : "border-border text-muted-foreground"}`}
          >
            {f.label}
          </button>
        ))}
      </div>
      <ul className="mt-2 space-y-2">
        {shown.map((row) => {
          const x = row[h];
          const isOpen = open === row.id;
          return (
            <li key={row.id} className="rounded-2xl border border-border bg-card">
              <button type="button" onClick={() => setOpen(isOpen ? null : row.id)} aria-expanded={isOpen} className="block w-full px-4 py-3 text-left">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate text-[1.0625rem] font-bold">{row.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{KIND_LABEL[row.kind]} · 일변동성 {row.sigmaDailyPct}%</span>
                </div>
                <div className="mt-1.5 grid grid-cols-3 gap-2 text-center">
                  <div>
                    <p className="text-[11px] text-muted-foreground">오를 확률</p>
                    <p className="text-lg font-bold tabular-nums">{x.mc.up.toFixed(0)}%</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground">+{x.threshold}% 이상</p>
                    <p className="text-lg font-bold tabular-nums text-up">▲{x.mc.above.toFixed(0)}%</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground">-{x.threshold}% 이하</p>
                    <p className="text-lg font-bold tabular-nums text-down">▼{x.mc.below.toFixed(0)}%</p>
                  </div>
                </div>
                <Bar above={x.mc.above} below={x.mc.below} />
                <p className="mt-1.5 text-[11px] text-muted-foreground">
                  n={fmtNum(row.nObs)}거래일 · 모의 {fmtNum(row.simulations)}회 {isOpen ? "▴" : "▾ 근거 보기"}
                </p>
              </button>
              {isOpen ? (
                <div className="space-y-1.5 border-t border-border px-4 py-3 text-[0.8125rem] leading-6">
                  <p>
                    <strong>{x.days}거래일 뒤 수익률 분포(모의)</strong>: 중앙 {signed(x.mc.p50)}, 가운데 50% 구간 {signed(x.mc.p25)} ~ {signed(x.mc.p75)}, 90% 구간 {signed(x.mc.p05)} ~ {signed(x.mc.p95)}
                  </p>
                  <p className="text-muted-foreground">
                    비교 ① 정규분포 근사: +{x.threshold}% 이상 {x.normal.above.toFixed(0)}% · -{x.threshold}% 이하 {x.normal.below.toFixed(0)}%
                  </p>
                  <p className="text-muted-foreground">
                    비교 ② 같은 기간 실제 빈도({fmtNum(x.historical.windows)}개 구간): 오른 비율 {x.historical.up.toFixed(0)}% · +{x.threshold}% 이상 {x.historical.above.toFixed(0)}% · -{x.threshold}% 이하 {x.historical.below.toFixed(0)}%
                    <span className="block text-[11px]">(이 기간의 상승 추세가 그대로 들어 있어 모의값보다 오른 쪽이 높을 수 있어요)</span>
                  </p>
                  <p className="text-muted-foreground">
                    방법: {row.periodStart}~{row.periodEnd} 일간 수익률로 EWMA(λ=0.94) 변동성 추정 → 표준화 잔차 복원추출 {fmtNum(row.simulations)}회, 평균 추세 0 가정. 현재 일변동성 {row.sigmaDailyPct}%(연 {row.sigmaAnnualPct}%), 같은 기간 중앙값 {row.sigmaMedianDailyPct}%.
                  </p>
                  {row.members ? <p className="text-muted-foreground">구성: {row.members.join(", ")} (동일가중)</p> : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
