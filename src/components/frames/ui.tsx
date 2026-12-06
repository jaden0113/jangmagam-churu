import type { ReactNode } from "react";
import { fmtNum } from "@/lib/format";

/** 한국식: 상승 빨강 ▲, 하락 파랑 ▼ */
export function Move({ pct, digits = 2, className = "" }: { pct: number; digits?: number; className?: string }) {
  if (!Number.isFinite(pct)) return <span className={className}>-</span>;
  const up = pct > 0;
  const down = pct < 0;
  return (
    <span className={`font-semibold tabular-nums ${up ? "text-up" : down ? "text-down" : "text-muted-foreground"} ${className}`}>
      {up ? "▲" : down ? "▼" : "–"}
      {fmtNum(Math.abs(pct), digits)}%
    </span>
  );
}

export function Pill({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "gold" | "up" | "down" | "green" | "amber" | "rose" }) {
  const map = {
    muted: "bg-muted text-muted-foreground",
    gold: "bg-gold/15 text-gold",
    up: "bg-up/12 text-up",
    down: "bg-down/12 text-down",
    green: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
    amber: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
    rose: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  } as const;
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${map[tone]}`}>{children}</span>;
}

export function SectionTitle({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="mb-2.5 mt-7 flex items-end justify-between gap-3">
      <h2 className="font-serif text-xl font-bold leading-tight">{children}</h2>
      {hint ? <span className="shrink-0 text-xs text-muted-foreground">{hint}</span> : null}
    </div>
  );
}

export function Disclaimer({ text, compact = false }: { text?: string; compact?: boolean }) {
  return (
    <p
      role="note"
      className={`rounded-xl border border-gold/50 bg-gold/10 px-3.5 text-gold ${compact ? "py-2 text-xs leading-5" : "py-3 text-[0.8125rem] leading-6"}`}
    >
      <strong className="font-bold">투자 권유 아님 · 과거 통계 기반 추정.</strong>{" "}
      {text ?? "숫자는 과거 시세와 현재 변동성으로 계산한 추정치이며 미래 수익을 보장하지 않습니다."}
    </p>
  );
}
