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
      <p className="mt-1.5 truncate text-[0.9375rem] font-semibold tabular-nums">{quote.closeText}</p>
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
        <div className="grid grid-cols-6 gap-2">
          {rest.map((q, i) => (
            <div key={q.id} className={rest.length % 3 === 2 && i >= rest.length - 2 ? "col-span-3" : "col-span-2"}>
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
        <div className="overflow-x-auto px-2 pb-3">
          <table className="w-full min-w-[560px] border-collapse text-sm">
            <caption className="sr-only">마감 성적</caption>
            <thead>
              <tr className="text-xs text-muted-foreground">
                {["구분", "종가", "전일 대비", "등락률", "비교일"].map((head, i) => (
                  <th key={head} className={`px-3 py-2 font-medium ${i === 0 ? "sticky left-0 bg-card text-left" : "text-right"}`}>
                    {head}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {quotes.map((q) => {
                const s = sign(q);
                return (
                  <tr key={q.id} className="border-t border-border/70">
                    <th className="sticky left-0 whitespace-nowrap bg-card px-3 py-2.5 text-left font-medium">{q.name}{q.id === "KRW" && fxProvisional ? <span className="ml-1 font-semibold text-gold">잠정</span> : null}</th>
                    <td className="px-3 py-2.5 text-right tabular-nums">{q.closeText}</td>
                    <td className={`px-3 py-2.5 text-right tabular-nums ${tone(s)}`}>{q.changeText}</td>
                    <td className={`px-3 py-2.5 text-right font-semibold tabular-nums ${tone(s)}`}>
                      {mark(s)}
                      {q.changePctText.replace(/^[+-]/, "")}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">{q.prevDateText}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
