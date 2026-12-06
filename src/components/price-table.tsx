import type { Quote } from "@/lib/types";

function tone(quote: Quote) {
  if (quote.changePct > 0) return "text-up";
  if (quote.changePct < 0) return "text-down";
  return "text-muted-foreground";
}

export function PriceTable({ quotes, fxProvisional = false }: { quotes: Quote[]; fxProvisional?: boolean }) {
  return (
    <div>
      <ul className="space-y-2 md:hidden">
        {quotes.map((quote) => (
          <li key={quote.id} className="rounded-2xl border border-border bg-card px-4 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-medium">{quote.name}{quote.id === "KRW" && fxProvisional ? " · 잠정" : ""}</span>
              <span className="tabular-nums">{quote.closeText}</span>
            </div>
            <p className={`mt-1 tabular-nums ${tone(quote)}`}>
              {quote.changeText} · {quote.changePctText}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              기준 {quote.dateText} · 비교 {quote.prevDateText}
            </p>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto rounded-2xl border border-border md:block">
        <table className="w-full min-w-[720px] border-collapse text-sm">
          <caption className="sr-only">마감 성적</caption>
          <thead className="bg-[#1b2430] text-white">
            <tr>
              {["구분", "종가", "전일 대비", "등락률", "기준일", "비교 거래일"].map((head) => (
                <th key={head} className="px-3 py-3 text-center font-medium">
                  {head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {quotes.map((quote, index) => (
              <tr key={quote.id} className={index % 2 ? "bg-muted/50" : "bg-card"}>
                <th className="px-3 py-3 text-left font-medium">{quote.name}{quote.id === "KRW" && fxProvisional ? " · 잠정" : ""}</th>
                <td className="px-3 py-3 text-center tabular-nums">{quote.closeText}</td>
                <td className={`px-3 py-3 text-center tabular-nums ${tone(quote)}`}>{quote.changeText}</td>
                <td className={`px-3 py-3 text-center tabular-nums ${tone(quote)}`}>{quote.changePctText}</td>
                <td className="px-3 py-3 text-center tabular-nums">{quote.dateText}</td>
                <td className="px-3 py-3 text-center tabular-nums">{quote.prevDateText}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
