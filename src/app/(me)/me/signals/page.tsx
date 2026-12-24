import type { Metadata } from "next";
import { AccuracyTable, ScoringRules } from "@/components/me/signal-accuracy";
import { PageHead } from "@/components/me/page-head";
import { fmtPrice } from "@/lib/format";
import { getAccuracy } from "@/lib/signals/store";
import { HORIZONS, hitRuleText } from "@/lib/signals/score";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "전략 신호 적중률", robots: { index: false, follow: false } };

function stamp(iso: string) {
  const k = new Date(new Date(iso).getTime() + 9 * 3600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${k.getUTCMonth() + 1}/${k.getUTCDate()} ${p(k.getUTCHours())}:${p(k.getUTCMinutes())}`;
}

export default async function SignalsPage() {
  const acc = await getAccuracy();
  return (
    <>
      <PageHead eyebrow="내 자산" title="전략 신호 적중률" />
      <section className="rounded-2xl border border-border bg-card px-4 py-4">
        {acc.total === 0 ? (
          <p className="text-sm leading-6 text-muted-foreground">아직 기록된 신호가 없어요. 장이 열려 있는 동안 5분마다 기록돼요.</p>
        ) : (
          <AccuracyTable acc={acc} />
        )}
        <h2 className="mt-4 text-xs font-medium text-muted-foreground">채점 방법</h2>
        <ScoringRules />
      </section>

      {acc.recent.length ? (
        <section className="mt-4 rounded-2xl border border-border bg-card px-4 py-4">
          <h2 className="text-sm font-medium text-muted-foreground">최근 신호 {acc.recent.length}건</h2>
          <ul className="mt-2 divide-y divide-border/70">
            {acc.recent.map(({ rec, outcomes }) => (
              <li key={`${rec.sym}-${rec.t}`} className="py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate font-medium">
                    {rec.name} <span className="text-xs font-normal text-gold">{rec.label}</span>
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{stamp(rec.t)}</span>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">기준가 {fmtPrice(rec.price, rec.cur)}{rec.held ? " · 보유" : ""}</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {HORIZONS.map((h) => {
                    const o = outcomes[h];
                    return (
                      <span key={h} className={`rounded-xl border px-2.5 py-1 text-[11px] tabular-nums ${o ? (o.hit ? "border-gold/50 text-gold" : "border-border text-muted-foreground") : "border-dashed border-border text-muted-foreground/60"}`}>
                        {h}일 {o ? `${o.ret > 0 ? "+" : ""}${o.ret.toFixed(1)}% ${o.hit ? "적중" : "빗나감"}` : "대기"}
                        {o ? <span className="mt-0.5 block text-[10px] font-normal leading-3 opacity-80">{hitRuleText(rec.act, rec.atrPct, h)}</span> : null}
                      </span>
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="mt-4 text-[11px] leading-5 text-muted-foreground">과거 신호의 사후 점검이며 투자 권유가 아닙니다. 표본이 적으면 우연일 수 있어요(n=10 미만은 흐리게 표시).</p>
    </>
  );
}
