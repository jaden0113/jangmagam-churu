import Link from "next/link";
import { ChevronRight, Target } from "lucide-react";
import { ACT_HINT, HORIZONS, SCORING_RULES, type Accuracy, type SignalAct } from "@/lib/signals/score";

const ROWS: { act: SignalAct; label: string }[] = [
  { act: "buy", label: "분할매수 후보" },
  { act: "sell", label: "분할매도 검토" },
  { act: "stop", label: "손절 검토" },
  { act: "watch", label: "관망" },
];

const MIN_N = 10;

function Rate({ n, rate }: { n: number; rate: number | null }) {
  if (!n || rate === null) return <span className="text-muted-foreground/60">–</span>;
  return (
    <span className={n < MIN_N ? "text-muted-foreground" : "font-semibold text-foreground"}>
      {rate.toFixed(0)}%<span className="ml-1 text-[10.5px] font-normal text-muted-foreground">n={n}</span>
    </span>
  );
}

function sinceText(since: string | null) {
  if (!since) return null;
  const k = new Date(new Date(since).getTime() + 9 * 3600_000);
  return `${k.getUTCMonth() + 1}/${k.getUTCDate()}부터`;
}

export function AccuracyTable({ acc }: { acc: Accuracy }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm tabular-nums">
        <thead>
          <tr className="text-left text-[11px] text-muted-foreground">
            <th className="py-1.5 pr-2 font-normal">신호 · 적중 조건</th>
            {HORIZONS.map((h) => (
              <th key={h} className="whitespace-nowrap py-1.5 pr-2 text-right font-normal">
                {h}일 뒤
                <span className="mt-0.5 block text-[10px] font-normal leading-3">거래일</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ROWS.map((r) => (
            <tr key={r.act} className="border-t border-border/70">
              <td className="py-2 pr-2">
                {r.label}
                <span className="mt-0.5 block break-keep text-[10.5px] font-normal leading-4 text-muted-foreground">{ACT_HINT[r.act]}</span>
              </td>
              {HORIZONS.map((h) => (
                <td key={h} className="py-2 pr-2 text-right">
                  <Rate n={acc.cells[r.act][h].n} rate={acc.cells[r.act][h].rate} />
                </td>
              ))}
            </tr>
          ))}
          <tr className="border-t border-border/70 text-muted-foreground">
            <td className="py-2 pr-2 text-xs">참고 · 같은 기간 오른 비율</td>
            {HORIZONS.map((h) => (
              <td key={h} className="py-2 pr-2 text-right text-xs">
                {acc.baseUp[h].rate === null ? "–" : `${acc.baseUp[h].rate!.toFixed(0)}% (n=${acc.baseUp[h].n})`}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** /me 홈의 요약 카드 */
export function SignalAccuracyCard({ acc }: { acc: Accuracy }) {
  const scored = Math.max(...HORIZONS.map((h) => acc.baseUp[h].n));
  return (
    <section className="mt-4 rounded-2xl border border-border bg-card px-4 py-5">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
          <Target className="size-4" /> 전략 신호 적중률
        </h2>
        <Link href="/me/signals" className="flex items-center text-xs text-gold">
          자세히 <ChevronRight className="size-3.5" />
        </Link>
      </div>
      {acc.total === 0 ? (
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          아직 기록된 신호가 없어요. 장이 열려 있는 동안 5분마다 현재 탭의 전략 신호가 기록되고, 1·5·20거래일 뒤에 맞았는지 채점해요.
        </p>
      ) : (
        <>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            {sinceText(acc.since)} 기록 {acc.total}건 · 채점된 건 {scored}건
            {scored < MIN_N ? " — 표본이 아직 적어서 참고만 하세요" : ""}
          </p>
          <div className="mt-2">
            <AccuracyTable acc={acc} />
          </div>
        </>
      )}
    </section>
  );
}

export function ScoringRules() {
  return (
    <ul className="mt-2 space-y-1.5 text-xs leading-5 text-muted-foreground">
      {SCORING_RULES.map((rule) => (
        <li key={rule} className="relative pl-3 before:absolute before:left-0 before:top-[0.6em] before:size-1 before:rounded-full before:bg-muted-foreground/60">
          {rule}
        </li>
      ))}
    </ul>
  );
}
