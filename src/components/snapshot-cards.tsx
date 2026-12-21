import type { Quote } from "@/lib/types";

const SHORT: Record<string, string> = { SOX: "반도체 SOX", TNX: "미 10년물", KRW: "원/달러", GSPC: "S&P 500", IXIC: "나스닥" };
const DOMESTIC = ["KS11", "KQ11", "005930", "000660"];
const GLOBAL = ["GSPC", "IXIC", "SOX", "KRW", "TNX"];

function sign(quote: Quote) {
  const v = quote.kind === "yield" ? quote.change : quote.changePct;
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}
const tone = (s: number) => (s > 0 ? "text-up" : s < 0 ? "text-down" : "text-muted-foreground");
const tint = (s: number) => (s > 0 ? "bg-up/10 border-up/30" : s < 0 ? "bg-down/10 border-down/30" : "bg-card border-border");
const mark = (s: number) => (s > 0 ? "▲" : s < 0 ? "▼" : "―");

function Pending({ on }: { on?: boolean }) {
  if (!on) return null;
  return <span className="ml-1 whitespace-nowrap text-[10.5px] font-semibold text-gold">잠정</span>;
}

function Card({ quote, big, provisional }: { quote: Quote; big?: boolean; provisional?: boolean }) {
  const s = sign(quote);
  const pct = quote.changePctText.replace(/^[+-]/, "");
  return (
    <div className={`min-w-0 rounded-2xl border px-3 py-3 ${tint(s)}`}>
      <p className="truncate text-[0.8125rem] font-medium text-muted-foreground">{SHORT[quote.id] ?? quote.name}<Pending on={provisional && quote.id === "KRW"} /></p>
      <p className={`mt-1 font-bold leading-none tabular-nums tracking-tight ${tone(s)} ${big ? "text-[1.75rem]" : "text-[1.375rem]"}`}>
        <span className="mr-0.5 text-[0.7em] align-[0.08em]">{mark(s)}</span>
        {pct}
      </p>
      <p className="mt-1.5 whitespace-nowrap text-[0.9375rem] font-semibold tabular-nums">{quote.closeText}</p>
    </div>
  );
}

function prevNote(quotes: Quote[]) {
  const groups = new Map<string, string[]>();
  for (const quote of quotes) {
    const [, m, d] = quote.prevDate.split("-");
    const key = `${Number(m)}/${Number(d)}`;
    groups.set(key, [...(groups.get(key) ?? []), quote.name]);
  }
  return [...groups.entries()];
}

export function SnapshotCards({ quotes, fxProvisional = false }: { quotes: Quote[]; fxProvisional?: boolean }) {
  const byId = new Map(quotes.map((q) => [q.id, q]));
  const pick = (ids: string[]) => ids.map((id) => byId.get(id)).filter((q): q is Quote => !!q);
  const domestic = pick(DOMESTIC);
  const global = pick(GLOBAL);
  const extra = quotes.filter((q) => ![...DOMESTIC, ...GLOBAL].includes(q.id));
  const rest = [...global, ...extra];
  return (
    <section aria-label="한눈에 보는 마감 성적" className="space-y-3">
      <div>
        <p className="mb-1.5 text-[0.8125rem] font-semibold text-muted-foreground">국내 증시</p>
        <div className="grid grid-cols-2 gap-2">
          {domestic.map((q) => (
            <Card key={q.id} quote={q} big />
          ))}
        </div>
      </div>
      <div>
        <p className="mb-1.5 text-[0.8125rem] font-semibold text-muted-foreground">미국 · 환율 · 금리</p>
        <div className="grid grid-cols-2 gap-2 min-[380px]:grid-cols-6">
          {rest.map((q, i) => (
            <div key={q.id} className={rest.length % 3 === 2 && i >= rest.length - 2 ? "min-[380px]:col-span-3" : "min-[380px]:col-span-2"}>
              <Card quote={q} provisional={fxProvisional} />
            </div>
          ))}
        </div>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">
        등락은 직전 거래일 종가 대비.{" "}
        {prevNote(quotes).map(([d, names], i) => (
          <span key={d}>
            {i ? " · " : ""}
            <span className="text-foreground/80">{d} 대비</span>: {names.join("·")}
          </span>
        ))}
      </p>
      <details className="group rounded-2xl border border-border bg-card">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 text-sm font-medium">
          표로 자세히 보기
          <span className="text-muted-foreground transition-transform group-open:rotate-180">⌄</span>
        </summary>
        <ul className="space-y-2 px-3 pb-3">
          {quotes.map((q) => {
            const s = sign(q);
            return (
              <li key={q.id} className="rounded-xl bg-muted/50 px-3 py-2.5">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-medium">
                    {q.name}
                    {q.id === "KRW" && fxProvisional ? <span className="ml-1 font-semibold text-gold">잠정</span> : null}
                  </span>
                  <span className="whitespace-nowrap tabular-nums">{q.closeText}</span>
                </div>
                <p className={`mt-0.5 tabular-nums ${tone(s)}`}>
                  {q.changeText} · {mark(s)}
                  {q.changePctText.replace(/^[+-]/, "")}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">비교 {q.prevDateText}</p>
              </li>
            );
          })}
        </ul>
      </details>
    </section>
  );
}
