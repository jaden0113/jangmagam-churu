import Image from "next/image";
import type { Brief } from "@/lib/types";
import { renderMarkdown } from "@/lib/markdown";
import { QuoteChart } from "./quote-chart";
import { SnapshotCards } from "./snapshot-cards";
import { annotateFxProvisional } from "@/lib/fx-brief";

function ChartSlot({ brief, file, fxProvisional }: { brief: Brief; file: string; fxProvisional?: boolean }) {
  const image = brief.data.images.find((item) => item.file === file);
  const quotes = (image?.quoteIds ?? [])
    .map((id) => brief.data.quotes.find((quote) => quote.id === id))
    .filter((quote) => quote !== undefined);
  if (file === "04_daily_table.png") {
    return <SnapshotCards quotes={brief.data.quotes} fxProvisional={fxProvisional} />;
  }
  return (
    <div className="space-y-3">
      {quotes.map((quote) => (
        <QuoteChart key={quote.id} quote={quote} series={brief.data.series[quote.id] ?? []} provisional={fxProvisional && quote.id === "KRW"} />
      ))}
    </div>
  );
}

function sectionKind(chunk: string) {
  const heading = chunk.match(/^##\s+(.+)$/m)?.[1] ?? "";
  if (heading.includes("핵심 요약")) return "summary";
  if (heading.includes("체크포인트")) return "watch";
  if (heading.includes("그래서 무엇이")) return "insight";
  return "plain";
}

function TextBlock({ markdown }: { markdown: string }) {
  // 맨 앞의 "---" 아래는 면책·출처·해시태그라서 작게 보여 준다.
  const [main, ...tailParts] = markdown.split(/^---\s*$/m);
  const tail = tailParts.join("---").trim();
  const chunks = main.split(/^(?=## )/m).filter((chunk) => chunk.trim());
  return (
    <>
      {chunks.map((chunk, index) => {
        const html = renderMarkdown(chunk, false, true);
        if (!html.trim()) return null;
        return <section key={index} data-kind={sectionKind(chunk)} className="brief-prose brief-sec" dangerouslySetInnerHTML={{ __html: html }} />;
      })}
      {tail ? <div className="brief-prose brief-foot" dangerouslySetInnerHTML={{ __html: renderMarkdown(tail) }} /> : null}
    </>
  );
}

export function BriefArticleCharts({ brief, files, fxProvisional = false }: { brief: Brief; files: string[]; fxProvisional?: boolean }) {
  if (!files.length) return null;
  return (
    <div className="space-y-3">
      {files.map((file) => (
        <ChartSlot key={file} brief={brief} file={file} fxProvisional={fxProvisional} />
      ))}
    </div>
  );
}

export function BriefArticle({ brief, fxProvisional = false }: { brief: Brief; fxProvisional?: boolean }) {
  const parts = brief.body.split(/\[\[IMAGE:([a-zA-Z0-9_.-]+)\]\]/g);
  return (
    <div className="space-y-7">
      {parts.map((part, index) => {
        if (index % 2 === 1) return <ChartSlot key={`${part}-${index}`} brief={brief} file={part} fxProvisional={fxProvisional} />;
        if (!part.trim()) return null;
        return <TextBlock key={index} markdown={fxProvisional ? annotateFxProvisional(part) : part} />;
      })}
    </div>
  );
}

export function OriginalCharts({ brief }: { brief: Brief }) {
  const v = encodeURIComponent(brief.data.generatedAt);
  return (
    <details className="group mt-10 rounded-2xl border border-border bg-card">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 text-sm font-medium">
        블로그용 원본 그림 보기 (네이버에 올리는 PNG {brief.data.images.length}장)
        <span className="text-muted-foreground transition-transform group-open:rotate-180">⌄</span>
      </summary>
      <div className="space-y-4 px-3 pb-4">
        <p className="text-sm leading-6 text-muted-foreground">
          네이버 글에는 이 PNG를 올립니다. 화면 위 차트는 같은 종가를 휴대폰 폭에 맞춰 다시 그린 것입니다.
        </p>
        {brief.data.images.map((image) => (
          <figure key={image.file} className="overflow-hidden rounded-xl border border-border bg-white">
            <Image
              src={`/media/${brief.date}/${image.file}?v=${v}`}
              alt={image.caption}
              width={1080}
              height={1400}
              unoptimized
              loading="lazy"
              className="h-auto w-full"
            />
            <figcaption className="bg-white px-3 py-2 text-xs text-[#5e584e]">{image.caption}</figcaption>
          </figure>
        ))}
      </div>
    </details>
  );
}
