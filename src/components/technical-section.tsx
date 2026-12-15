import type { TechnicalReport, TechnicalTicker } from "@/lib/types";
import { HashSection } from "./hash-section";

const SOURCE_LABEL: Record<string, string> = {
  pykrx: "pykrx",
  yfinance: "yfinance",
  naver: "네이버",
};

function trendClass(trend: TechnicalTicker["trend"]) {
  if (trend === "up") return "border-up/40 text-up";
  if (trend === "down") return "border-down/40 text-down";
  return "border-border text-muted-foreground";
}

function TickerCard({ ticker }: { ticker: TechnicalTicker }) {
  if (!ticker.ok) {
    return (
      <article className="min-w-0 rounded-xl border border-border bg-background px-3 py-3">
        <h3 className="text-base font-semibold">{ticker.name}</h3>
        <p className="mt-1 text-sm text-muted-foreground">데이터 없음</p>
      </article>
    );
  }
  const source = ticker.source ? SOURCE_LABEL[ticker.source] ?? ticker.source : null;
  const sourceNote = source ? `${source}${ticker.adjusted ? " · 수정주가" : ""}${ticker.krxClose ? " · 최근 종가 KRX" : ""}` : null;
  return (
    <article className="min-w-0 rounded-xl border border-border bg-background px-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">{ticker.name}</h3>
        <div className="flex flex-wrap gap-1.5">
          <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${trendClass(ticker.trend)}`}>{ticker.trendLabel}</span>
          <span
            className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${
              ticker.alignment === "match" ? "border-gold/50 text-gold" : "border-border text-muted-foreground"
            }`}
          >
            {ticker.alignmentLabel}
          </span>
        </div>
      </div>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        {ticker.market === "US" ? "미국" : "한국"} {ticker.asOfText} 종가
        {sourceNote ? ` · 출처 ${sourceNote}` : ""}
      </p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{ticker.closeText}</p>
      <ul className="mt-2 flex flex-wrap gap-1.5">
        <li className="whitespace-nowrap rounded-full border border-border px-2 py-1 text-xs tabular-nums">RSI {ticker.rsiText}</li>
        <li className="whitespace-nowrap rounded-full border border-border px-2 py-1 text-xs tabular-nums">MACD 히스토그램 {ticker.macd?.histogramText}</li>
        <li className="whitespace-nowrap rounded-full border border-border px-2 py-1 text-xs tabular-nums">%b {ticker.bollinger?.pctBText}</li>
        {ticker.volume ? <li className="whitespace-nowrap rounded-full border border-border px-2 py-1 text-xs tabular-nums">거래량 {ticker.volume.ratioText}</li> : null}
      </ul>
      <p className="mt-2 text-sm leading-6 break-keep">{ticker.text}</p>
      <div className="mt-2 space-y-1 text-sm leading-6">
        <p className="text-xs text-muted-foreground">내일 볼 가격</p>
        <p className="break-keep">
          지지{" "}
          <span className="font-semibold tabular-nums">{ticker.support ? ticker.support.priceText : "없음"}</span>
          {ticker.support ? <span className="text-muted-foreground"> {ticker.support.basis}</span> : null}
        </p>
        <p className="break-keep">
          저항{" "}
          <span className="font-semibold tabular-nums">{ticker.resistance ? ticker.resistance.priceText : "없음"}</span>
          {ticker.resistance ? <span className="text-muted-foreground"> {ticker.resistance.basis}</span> : null}
        </p>
      </div>
    </article>
  );
}

/** 홈 타일 아래, 브리핑·지난 브리핑에 같이 둔다. 가장 강한 신호는 접지 않아도 보인다. */
export function TechnicalSection({ technical, className = "mt-3" }: { technical?: TechnicalReport | null; className?: string }) {
  if (!technical?.tickers?.length) return null;
  return (
    <section aria-label="차트 기술적 분석" className={className} data-technical>
      <div className="rounded-2xl border border-border bg-card px-4 py-3">
        <p className="text-xs text-muted-foreground">오늘의 가장 강한 신호</p>
        <p className="mt-1 text-sm leading-6 break-keep">{technical.strongest.text}</p>
      </div>
      <div className="mt-2">
        <HashSection id="technical" title="차트 기술적 분석">
          <div className="space-y-2.5">
            {technical.tickers.map((ticker) => (
              <TickerCard key={ticker.id} ticker={ticker} />
            ))}
          </div>
          <p className="text-xs leading-5 break-keep text-muted-foreground">{technical.disclaimer}</p>
        </HashSection>
      </div>
    </section>
  );
}
