export type QuoteKind = "index" | "krw" | "fx" | "yield";

export type Quote = {
  id: string;
  ticker: string;
  name: string;
  kind: QuoteKind;
  color: string;
  ylabel: string;
  decimals: number;
  close: number;
  prevClose: number;
  change: number;
  changePct: number;
  date: string;
  prevDate: string;
  closeText: string;
  prevCloseText: string;
  changeText: string;
  changePctText: string;
  dateText: string;
  prevDateText: string;
  dateKorean: string;
  prevDateKorean: string;
};

export type SeriesPoint = { date: string; close: number };

export type BriefImage = {
  file: string;
  caption: string;
  quoteIds: string[];
};

export type MacroPoint = { date: string; value: number; yoy: number | null };

export type BriefData = {
  date: string;
  weekday: string;
  generatedAt: string;
  timezone: string;
  title: string;
  excerpt: string;
  /** 핵심 요약 3줄(굵게 표시 없는 글). 예전 브리프에는 없다. */
  summary?: string[];
  /** 같은 3줄, **굵게** 표시를 남긴 마크다운. */
  summaryMarkdown?: string[];
  hashtags: string[];
  disclaimer: string;
  sources: string[];
  priceBasis: string;
  /** 원/달러 하나은행 고시 확정 여부. final=false 이면 다음 영업일 행이 생기기 전 잠정값. */
  fx?: { final: boolean; asOf?: string; round?: number | null; checkedAt?: string };
  images: BriefImage[];
  quotes: Quote[];
  series: Record<string, SeriesPoint[]>;
  macro: {
    ok: boolean;
    error: string | null;
    fedTargetHigh?: number | null;
    fedTargetLow?: number | null;
    effectiveFunds?: number | null;
    cpi?: MacroPoint | null;
    ppi?: MacroPoint | null;
  };
  releases: {
    ok: boolean;
    error: string | null;
    items: { name: string; nameEn: string; date: string; time: string; timezone: string }[];
  };
  quoteOrder: string[];
};

export type BriefMeta = {
  editedTitle?: string | null;
  editedBody?: string | null;
  naverUrl?: string | null;
  postedAt?: string | null;
  updatedAt?: string | null;
};

export type BriefStatus = "generated" | "edited" | "posted";

export type Brief = {
  date: string;
  data: BriefData;
  generatedTitle: string;
  generatedBody: string;
  title: string;
  body: string;
  meta: BriefMeta;
  status: BriefStatus;
};
