import { annotateFxProvisional } from "./fx-brief.ts";
import { renderMarkdown } from "./markdown.ts";
import type { Brief, SeriesPoint } from "./types.ts";

/** 코스피 등락률(%) 절대값이 이 값 미만이면 구름, 그 이상 오르면 맑음, 내리면 비. */
export const KOSPI_MOOD_THRESHOLD = 0.5;

export type Mood = "clear" | "cloud" | "rain";

export const MOOD_LABEL: Record<Mood, string> = { clear: "맑음", cloud: "구름", rain: "비" };

export function moodFromKospi(changePct: number): Mood {
  if (!Number.isFinite(changePct)) return "cloud";
  if (changePct >= KOSPI_MOOD_THRESHOLD) return "clear";
  if (changePct <= -KOSPI_MOOD_THRESHOLD) return "rain";
  return "cloud";
}

export const SPARK_DAYS = 20;

export const HOME_TILES = [
  { id: "KQ11", label: "코스닥", section: "kospi" },
  { id: "005930", label: "삼성전자", section: "samsung" },
  { id: "000660", label: "SK하이닉스", section: "samsung" },
  { id: "GSPC", label: "S&P 500", section: "us" },
  { id: "IXIC", label: "나스닥", section: "us" },
  { id: "SOX", label: "SOX", section: "us" },
  { id: "KRW", label: "원/달러", section: "us" },
  { id: "TNX", label: "미 10년물", section: "us" },
] as const;

export function sparkCloses(series: SeriesPoint[] | undefined, days = SPARK_DAYS): number[] {
  if (!series?.length) return [];
  return series.slice(-days).map((point) => point.close);
}

/**
 * 브리핑 '그래서 무엇이 중요한가'의 첫 문장. 섹션이 없거나 문장이 없으면 null.
 * LLM을 호출하지 않고, 이미 쓰인 본문만 읽는다.
 */
export function firstInsightSentence(body: string): string | null {
  const match = body.match(/##\s*그래서 무엇이 중요한가[^\n]*\n([\s\S]*?)(?=\n## |\n---\s*$|$)/);
  if (!match) return null;
  const text = match[1]
    .replace(/^\s*[-*]\s*근거:.*$/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/\*\*/g, "")
    .replace(/\[[^\]]+\]\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  // 4.34% 처럼 숫자 중간의 점은 문장 끝이 아니다.
  const sentence = text.match(/^(.+?(?:(?<!\d)\.(?!\d)|[。!?]))(?:\s|$)/);
  if (sentence?.[1]) return sentence[1].trim();
  return text.length > 180 ? `${text.slice(0, 180).trim()}…` : text;
}

/** 홈 핵심 요약의 미국·환율·금리 한 줄을 미국 / 환율·금리 두 줄로 나눈다. 구분자는 · 로 맞춘다. */
export function splitSummaryUsFx(markdown: string): string {
  return markdown.replace(/^- .+$/gm, (line) => {
    if (!/원\/달러/.test(line) || !/(미국|S&P)/.test(line)) return line;
    const splitAt = line.search(/\s+·\s+\*\*원\/달러/);
    if (splitAt < 0) return line;
    const left = line.slice(0, splitAt).replace(/,\s+/g, " · ");
    const right = line.slice(splitAt).replace(/^\s+·\s+/, "");
    return `${left}\n- 환율·금리 ${right}`;
  });
}

const SECTION_IDS: [RegExp, string, string][] = [
  [/핵심 요약/, "summary", "핵심 요약"],
  [/코스피/, "kospi", "코스피·코스닥"],
  [/삼성/, "samsung", "삼성전자·SK하이닉스"],
  [/미국/, "us", "미국 증시·환율·금리"],
  [/금리/, "rates", "금리·물가"],
  [/체크포인트/, "checkpoint", "다음 체크포인트"],
  [/그래서 무엇이/, "insight", "그래서 무엇이 중요한가"],
];

export type HomeBlock = {
  id: string;
  title: string;
  html: string;
  images: string[];
  collapsible: boolean;
};

function sectionOf(heading: string, index: number): { id: string; title: string; collapsible: boolean } {
  for (const [re, id, title] of SECTION_IDS) {
    if (re.test(heading)) return { id, title, collapsible: id !== "summary" };
  }
  return { id: `sec-${index}`, title: heading || "본문", collapsible: true };
}

/** 본문을 섹션으로 나누고, 표 이미지는 접히는 '마감 성적'으로 분리한다. */
export function splitBrief(body: string, fxProvisional: boolean): { blocks: HomeBlock[]; footHtml: string } {
  const text = fxProvisional ? annotateFxProvisional(body) : body;
  const parts = text.split(/\[\[IMAGE:([a-zA-Z0-9_.-]+)\]\]/g);
  const blocks: HomeBlock[] = [];
  let foot = "";

  const pushText = (chunk: string) => {
    const [main, ...tailParts] = chunk.split(/^---\s*$/m);
    let tail = tailParts.join("\n---\n");
    // '---' 뒤에 해설 제목이 붙어 있어도 섹션으로 살린다.
    const tailHeading = tail.search(/^## /m);
    let extra = "";
    if (tailHeading >= 0) {
      extra = tail.slice(tailHeading);
      tail = tail.slice(0, tailHeading);
    }
    if (tail.trim()) foot += `${tail.trim()}\n`;
    for (const piece of `${main}\n${extra}`.split(/^(?=## )/m)) {
      if (!piece.trim()) continue;
      const heading = piece.match(/^##\s+(.+)$/m)?.[1]?.trim() ?? "";
      // 맨 앞 # 제목은 화면 제목과 같으므로 섹션으로 두지 않는다.
      if (!heading && !piece.replace(/^#\s+.+\n*/, "").trim()) continue;
      const meta = sectionOf(heading, blocks.length);
      const markdown = meta.collapsible && heading ? piece.replace(/^##\s+.+\n?/, "") : piece;
      const html = renderMarkdown(meta.id === "summary" ? splitSummaryUsFx(markdown) : markdown, false, true);
      if (!html.trim() && meta.id !== "summary") continue;
      blocks.push({ ...meta, html, images: [] });
    }
  };

  for (let i = 0; i < parts.length; i += 1) {
    if (i % 2 === 1) {
      const file = parts[i];
      if (file === "04_daily_table.png") {
        blocks.push({ id: "table", title: "마감 성적", html: "", images: [file], collapsible: true });
      } else {
        const last = blocks[blocks.length - 1];
        if (last) last.images.push(file);
        else blocks.push({ id: "table", title: "마감 성적", html: "", images: [file], collapsible: true });
      }
    } else if (parts[i].trim()) {
      pushText(parts[i]);
    }
  }

  return { blocks, footHtml: foot.trim() ? renderMarkdown(foot.trim()) : "" };
}

export function homeModel(brief: Brief, fxProvisional: boolean) {
  const kospi = brief.data.quotes.find((quote) => quote.id === "KS11");
  const mood = moodFromKospi(kospi?.changePct ?? Number.NaN);
  return {
    mood,
    kospi,
    sentence: firstInsightSentence(brief.body),
    ...splitBrief(brief.body, fxProvisional),
  };
}
