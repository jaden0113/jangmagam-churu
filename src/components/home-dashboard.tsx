import Link from "next/link";
import { ChevronRight, Cloud, CloudRain, Sun } from "lucide-react";
import type { Brief, Quote } from "@/lib/types";
import { briefFxProvisional } from "@/lib/fx-brief";
import { HOME_TILES, MOOD_LABEL, homeModel, sparkCloses, type Mood } from "@/lib/home-brief";
import { tone } from "@/lib/format";
import { BriefArticleCharts, OriginalCharts } from "./brief-article";
import { HashSection } from "./hash-section";
import { ChurIcon } from "./me/chur-icon";
import { TechnicalSection } from "./technical-section";

function signOf(quote: Quote) {
  if (quote.change > 0 || quote.changePct > 0) return 1;
  if (quote.change < 0 || quote.changePct < 0) return -1;
  return 0;
}

function MiniSpark({ values, direction, className = "mt-1.5 h-8 w-full" }: { values: number[]; direction: number; className?: string }) {
  if (values.length === 0) return null;
  const w = 128;
  const h = 32;
  const pad = 1.5;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const y = (v: number) => pad + (1 - (v - lo) / (hi - lo || 1)) * (h - pad * 2);
  const x = (i: number) => (values.length === 1 ? w / 2 : pad + (i / (values.length - 1)) * (w - pad * 2));
  const color = direction > 0 ? "var(--up)" : direction < 0 ? "var(--down)" : "var(--muted-foreground)";
  const d = values.map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={className} role="img" aria-label={`최근 ${values.length}거래일`}>
      {values.length === 1 ? <circle cx={x(0)} cy={y(values[0])} r="2" fill={color} /> : <path d={d} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />}
    </svg>
  );
}

function WeatherIcon({ mood }: { mood: Mood }) {
  const Icon = mood === "clear" ? Sun : mood === "rain" ? CloudRain : Cloud;
  return <Icon className="size-9 text-foreground" strokeWidth={1.5} aria-hidden />;
}

export function HomeDashboard({ brief, newerDates = [] }: { brief: Brief; newerDates?: readonly string[] }) {
  const fxProvisional = briefFxProvisional(brief.data.fx, brief.date, newerDates);
  const model = homeModel(brief, fxProvisional);
  const byId = new Map(brief.data.quotes.map((quote) => [quote.id, quote]));
  const mark = (n: number) => (n > 0 ? "▲" : n < 0 ? "▼" : "―");
  const tiles = HOME_TILES.flatMap((tile) => {
    const quote = byId.get(tile.id);
    return quote ? [{ tile, quote }] : [];
  });

  return (
    <article className="mx-auto max-w-[42rem]">
      <section className="rounded-2xl border border-border bg-card px-4 py-4" aria-label="오늘의 분위기">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[13px] text-muted-foreground">
              {brief.data.date.replaceAll("-", ".")} {brief.data.weekday}
            </p>
            <h1 className="mt-1 font-serif text-[2.35rem] font-bold leading-none tracking-tight">{MOOD_LABEL[model.mood]}</h1>
            <p className="mt-1.5 text-sm text-muted-foreground">오늘의 분위기</p>
          </div>
          <WeatherIcon mood={model.mood} />
        </div>
        {model.kospi ? (
          <div className="mt-4 flex items-end justify-between gap-3 border-t border-border pt-3">
            <div className="min-w-0">
              <p className="text-[13px] text-muted-foreground">코스피</p>
              <p className="mt-0.5 font-serif text-[1.85rem] font-bold leading-none tabular-nums tracking-tight">{model.kospi.closeText}</p>
            </div>
            <p className={`shrink-0 text-lg font-semibold tabular-nums ${tone(model.kospi.changePct)}`}>
              {mark(signOf(model.kospi))}
              {model.kospi.changePctText.replace(/^[+-]/, "")}
            </p>
          </div>
        ) : null}
        {model.sentence ? (
          <div className="mt-4 flex items-start gap-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border text-gold" aria-hidden>
              <ChurIcon className="size-5" />
            </span>
            <p className="min-w-0 flex-1 rounded-2xl rounded-tl-md border border-border bg-background px-3 py-2 text-sm leading-6 break-keep">
              <span className="sr-only">츄르 한마디. </span>
              {model.sentence}
            </p>
          </div>
        ) : null}
      </section>

      <div className="mt-3 grid grid-cols-2 gap-2.5">
        {tiles.map(({ tile, quote }, index) => {
          const direction = signOf(quote);
          const spark = sparkCloses(brief.data.series[quote.id]);
          // 타일이 홀수 개면 마지막 하나가 혼자 한 줄을 차지하며 빈 칸이 생긴다 → 두 칸을 가로로 쓰고 높이를 줄인다(360px 홈 높이 2,800 기준).
          if (tiles.length % 2 === 1 && index === tiles.length - 1) {
            return (
              <a
                key={tile.id}
                href={`#${tile.section}`}
                data-wide-tile
                className="col-span-2 flex items-center justify-between gap-3 rounded-2xl border border-border bg-card px-3 py-2.5 active:bg-muted"
              >
                <div className="min-w-0">
                  <p className="text-sm text-muted-foreground">{tile.label}</p>
                  <p className="mt-0.5 whitespace-nowrap text-[1.05rem] font-semibold tabular-nums tracking-tight">{quote.closeText}</p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <MiniSpark values={spark} direction={direction} className="h-8 w-24" />
                  <p className={`w-[4.5rem] text-right text-sm font-semibold tabular-nums ${tone(direction)}`}>
                    {mark(direction)}
                    {quote.changePctText.replace(/^[+-]/, "")}
                  </p>
                </div>
              </a>
            );
          }
          return (
            <a
              key={tile.id}
              href={`#${tile.section}`}
              className="rounded-2xl border border-border bg-card px-3 py-2.5 active:bg-muted"
            >
              <p className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
                {tile.label}
                {fxProvisional && quote.id === "KRW" ? (
                  <span className="rounded-full border border-gold/50 px-1.5 py-0.5 text-[13px] font-semibold leading-none text-gold">잠정</span>
                ) : null}
              </p>
              <p className="mt-0.5 whitespace-nowrap text-[1.05rem] font-semibold tabular-nums tracking-tight">{quote.closeText}</p>
              <p className={`text-sm font-semibold tabular-nums ${tone(direction)}`}>
                {mark(direction)}
                {quote.changePctText.replace(/^[+-]/, "")}
              </p>
              <MiniSpark values={spark} direction={direction} />
            </a>
          );
        })}
      </div>

      <Link
        href="/us"
        className="mt-2 flex min-h-11 items-center justify-between rounded-2xl border border-border bg-card px-3.5 text-sm font-medium active:bg-muted"
      >
        <span>미국 주도섹터 보기</span>
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
      </Link>

      <TechnicalSection technical={brief.data.technical} />

      <h2 className="mt-6 font-serif text-xl font-bold leading-snug">{brief.title}</h2>

      <div className="mt-4 space-y-2.5">
        {model.blocks.map((block) => {
          const body = (
            <>
              {block.html ? (
                <div
                  className={`brief-prose ${block.id === "summary" ? "brief-sec" : ""}`}
                  data-kind={block.id === "summary" ? "summary" : block.id === "insight" ? "insight" : block.id === "checkpoint" ? "watch" : "plain"}
                  dangerouslySetInnerHTML={{ __html: block.html }}
                />
              ) : null}
              <BriefArticleCharts brief={brief} files={block.images} fxProvisional={fxProvisional} />
            </>
          );
          if (!block.collapsible) {
            return (
              <section key={block.id} id={block.id} className="scroll-mt-28">
                {body}
              </section>
            );
          }
          return (
            <HashSection key={block.id} id={block.id} title={block.title} defaultOpen={block.id === "insight"} accent={block.id === "insight"}>
              {body}
            </HashSection>
          );
        })}
      </div>

      {model.footHtml ? <div className="brief-prose brief-foot" dangerouslySetInnerHTML={{ __html: model.footHtml }} /> : null}
      <OriginalCharts brief={brief} />
      <p className="mt-8 text-sm leading-6 text-muted-foreground">
        다른 날은{" "}
        <Link href="/archive" className="inline-flex min-h-[44px] items-center text-gold underline-offset-2 hover:underline">
          지난 마감
        </Link>
        에서 봅니다. 이 글의 주소는{" "}
        <Link href={`/brief/${brief.date}`} className="inline-flex min-h-[44px] items-center text-gold underline-offset-2 hover:underline">
          /brief/{brief.date}
        </Link>
        입니다.
      </p>
    </article>
  );
}
