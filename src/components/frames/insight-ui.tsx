import type { ReactNode } from "react";

export const hhmm = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
export const nw = (node: ReactNode, key: string) => (
  <span key={key} className="whitespace-nowrap">
    {node}
  </span>
);
/** 출처 이름을 표 안에 들어가는 짧은 말로 */
export const srcShort = (source: string | undefined) => (!source ? "" : source.includes("재무부") ? "재무부" : source.includes("네이버") ? "네이버" : source.includes("FRED") ? "FRED" : source.includes("Yahoo") ? "Yahoo" : source);
export const signed = (v: number, d = 2) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}`;
export const tone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "text-muted-foreground");

/** 접었다 펴는 카드. 접힌 줄에 핵심 숫자가 모두 보이도록 제목+칩은 윗줄, 숫자는 아랫줄에서 줄바꿈한다(말줄임 없음). */
export function Fold({ title, value, chip, children, defaultOpen = false, accent = false }: { title: string; value?: ReactNode; chip?: ReactNode; children: ReactNode; defaultOpen?: boolean; accent?: boolean }) {
  return (
    <details open={defaultOpen} className={`group rounded-2xl border bg-card ${accent ? "border-gold/45" : "border-border"}`}>
      <summary className="block min-h-14 cursor-pointer list-none px-3.5 py-2.5 [&::-webkit-details-marker]:hidden">
        <div className="flex items-start justify-between gap-2">
          <p className="min-w-0 text-[11px] font-medium leading-4 text-muted-foreground">{title}</p>
          <div className="flex shrink-0 items-center gap-1.5">
            {chip}
            <span aria-hidden className="text-xs text-muted-foreground transition-transform group-open:rotate-180">
              ▾
            </span>
          </div>
        </div>
        <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-[0.9375rem] font-semibold leading-snug tabular-nums">{value}</div>
      </summary>
      <div className="space-y-2.5 border-t border-border/60 px-3.5 pb-3.5 pt-3 text-[0.8125rem] leading-5">{children}</div>
    </details>
  );
}

export function Unavailable({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed border-border bg-muted/40 px-2.5 py-1.5 text-xs leading-5 text-muted-foreground">
      <span className="mr-1.5 font-semibold text-foreground/80">확인 불가</span>
      {children}
    </p>
  );
}

export function Kv({ k, v, sub }: { k: string; v: ReactNode; sub?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-muted-foreground">
        {k}
        {sub ? <span className="ml-1 text-[10.5px] text-muted-foreground/70">{sub}</span> : null}
      </span>
      <span className="font-semibold tabular-nums">{v}</span>
    </div>
  );
}

