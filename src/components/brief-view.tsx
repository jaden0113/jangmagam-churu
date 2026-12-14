import Link from "next/link";
import type { Brief } from "@/lib/types";
import { BriefArticle, OriginalCharts } from "./brief-article";
import { TechnicalSection } from "./technical-section";
import { briefFxProvisional } from "@/lib/fx-brief";

function tone(pct: number) {
  if (pct > 0) return "text-up";
  if (pct < 0) return "text-down";
  return "text-muted-foreground";
}

export function BriefView({ brief, newerDates = [] }: { brief: Brief; newerDates?: readonly string[] }) {
  // 새 형식의 글은 맨 위에 핵심 요약과 카드가 있다. 예전 글(요약 없음)에만 작은 지수 카드를 따로 보여 준다.
  const hasSummary = brief.body.includes("## 핵심 요약");
  const highlights = ["KS11", "KQ11", "005930", "000660"]
    .map((id) => brief.data.quotes.find((quote) => quote.id === id))
    .filter((quote) => quote !== undefined);
  return (
    <article className="mx-auto max-w-[42rem]">
      <p className="text-sm font-medium text-gold">
        {brief.data.date.replaceAll("-", ".")} {brief.data.weekday} · 한국 증시 마감
      </p>
      <h1 className="mt-2 font-serif text-[1.65rem] font-bold leading-[1.35] tracking-tight sm:text-4xl">{brief.title}</h1>
      {!hasSummary ? (
        <div className="mt-5 grid grid-cols-2 gap-2">
          {highlights.map((quote) => (
            <div key={quote.id} className="min-w-0 rounded-2xl border border-border bg-card px-3 py-3">
              <p className="text-xs text-muted-foreground">{quote.name}</p>
              <p className="mt-1 text-lg font-semibold tabular-nums tracking-tight">{quote.closeText}</p>
              <p className={`text-sm tabular-nums ${tone(quote.changePct)}`}>{quote.changePctText}</p>
            </div>
          ))}
        </div>
      ) : null}
      <TechnicalSection technical={brief.data.technical} className="mt-6" />
      <div className="mt-6">
        <BriefArticle brief={brief} fxProvisional={briefFxProvisional(brief.data.fx, brief.date, newerDates)} />
      </div>
      <OriginalCharts brief={brief} />
      <p className="mt-8 text-sm leading-6 text-muted-foreground">
        다른 날은 <Link href="/archive" className="text-gold underline-offset-2 hover:underline">지난 마감</Link>에서 봅니다.
        이 글의 주소는 <Link href={`/brief/${brief.date}`} className="text-gold underline-offset-2 hover:underline">/brief/{brief.date}</Link>입니다.
      </p>
    </article>
  );
}
