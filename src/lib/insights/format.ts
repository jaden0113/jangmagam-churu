// 인사이트 스냅샷(pipeline/insights.py 가 /data/insights/insights.json 에 쓴다)의 형태와 순수 도우미. 브라우저에서도 쓰므로 node:fs 를 쓰지 않는다.
export type FrameworkItem = {
  key: string;
  category: "change" | "divergence" | "risk" | "flows" | "watch";
  label: string;
  title: string;
  text: string;
  number: string;
  asOf: string;
  tone: "risk" | "info" | "up" | "down";
};

export type FedImplied = {
  available: boolean;
  label: string;
  link: string;
  reason?: string;
  contracts?: { month: string; ticker: string; price: number; impliedPct: number; asOf: string }[];
  effr?: number;
  effrAsOf?: string | null;
  meetingEffective?: string;
  impliedAfterPct?: number;
  deltaBp?: number;
  expectedBp?: number;
  /** 25bp 단위 인접 두 결과의 혼합. bp>0 인상, <0 인하, 0 동결 */
  outcomes?: { bp: number; pct: number }[];
  hikeProbPct?: number;
  cutProbPct?: number;
  holdProbPct?: number;
  priceBasis?: string;
  basis?: string;
  note?: string;
  read?: string;
};

export type IntradayRow = {
  date: string;
  prevClose: number;
  high: number;
  low: number;
  close: number;
  highPct: number;
  lowPct: number;
  closePct: number;
  giveBackPp: number;
  /** 종가가 그날 고가보다 몇 % 낮은가(고가 기준 되돌림률, v15) */
  fromHighPct?: number | null;
  open?: number;
  bouncePp: number;
  flag: "profit_taking" | "fade" | "rebound" | null;
};

export type SoxStock = { name: string; latest: { soxDate: string; krDate: string; sox: number; kr: number } | null; samples: number; sameDirectionPct: number | null; corr: number | null };

export type FlowSide = { qty: number; estEok: number; streak: number; side: number };

export type MarketFlow = {
  date: string;
  individual: number;
  foreign: number;
  institution: number;
  provisional: boolean;
  foreignStreak: number;
  foreignSide: number;
  institutionStreak: number;
  institutionSide: number;
  recordedDays: number;
  indexPct: number | null;
  foreignVsIndividualOpposite: boolean;
};

export type MoveItem = { asOf: string; value: number; prev: number; d1: number | null; d5: number | null; unit: "pct" | "bp"; source?: string; live?: boolean };

export type EquitiesBlock =
  | { available: false; reason: string }
  | { available: true; direction: "up" | "down" | "mixed"; threshold: number; items: Record<string, { name: string; d1: number; asOf: string; market: "us" | "kr"; partial?: boolean }> };

export type LowSince = { lowestInData: boolean; since?: string; sinceClose?: number; years: number | null; dataFrom: string } | null;
export type FxLeg = {
  asOf: string;
  value: number;
  prev: number | null;
  change: number | null;
  d1: number | null;
  d5: number | null;
  final: boolean;
  round?: number | null;
  noticeAt?: string | null;
  noticeIso?: string | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
};
export type FxCross = {
  available: boolean;
  usdkrw: FxLeg | null;
  jpykrw: (Omit<FxLeg, "low" | "high" | "open"> & { low?: LowSince; historyFrom?: string | null; historyDays?: number; finalLow?: { asOf: string; value: number; low: LowSince } | null; recentLow?: { asOf: string; value: number; low: LowSince } | null }) | null;
  usdjpy: FxLeg | null;
  sources: Record<string, string>;
  missing: string[];
  implied: { usdjpy: number; asOf: string; noticeAt: string | null; label: string; gapVsMarket: number | null } | null;
};
export type WeeklySpRow = { week: string; close: number; ma200: number; gapPct: number; wkPct: number | null; done: boolean };
export type WeeklySemisRow = { week: string; sox: number | null; done: boolean; [code: string]: number | null | boolean | string };
export type WeeklyBlock = {
  sp200: { available: false; reason: string } | { available: true; rows: WeeklySpRow[]; aboveWeeks: number; doneWeeks: number };
  semis: { available: false; reason: string } | { available: true; rows: WeeklySemisRow[]; stats: Record<string, { name: string; samples: number; corr: number | null; sameDirectionPct: number | null }>; weeks: number; basis: string };
};
export type BokBlock = {
  available: boolean;
  stale?: boolean;
  keyType?: string;
  fetchedAt?: string;
  source?: string;
  errors?: string[];
  forecast: { published: string; title: string; url: string; gdp: Record<string, number>; cpi: Record<string, number>; core?: Record<string, number> };
  cpi?: { recent: { period: string; value: number; yoy: number }[]; ytd: { year: string; avg: number; periods: number; through: string } | null; forecast: number | null; forecastYear: string; label: string };
  gdp?: { recent: { period: string; yoy: number }[]; ytd: { year: string; avg: number; periods: number; through: string } | null; forecast: number | null; forecastYear: string; label: string };
  semis?: { rows: { period: string; volume: number; volumeYoy: number; price: number; priceYoy: number }[]; read: string | null; label: string };
  rate?: { period: string; value: number; lastChange: string | null; prev: number | null };
  consensus: { available: boolean; reason: string };
};

export type InsightsData = {
  fxCross?: FxCross;
  weekly?: WeeklyBlock;
  bok?: BokBlock;
  version: number;
  generatedAt: string;
  generatedMs: number;
  date: string;
  krSession: "open" | "after" | "pre" | "closed";
  errors: string[];
  framework: { items: FrameworkItem[]; missing: string[] };
  fedImplied: FedImplied;
  upcoming: { when: string; name: string; iso: string }[];
  unavailable: { key: string; label: string; reason: string }[];
  sp200:
    | { available: false; reason: string }
    | { available: true; asOf: string; close: number; ma200: number; gapPct: number; prevGapPct: number; gap5dAgoPct: number | null; daysAbove: number; zone: string; read: string; crossedUp: boolean; crossedDown: boolean };
  semis:
    | { available: false; reason: string }
    | { available: true; soxDate: string; soxPct: number; verdict: "sync" | "diverge" | "partial" | "pending"; read: string; stocks: Record<string, SoxStock>; note: string | null; krPartial: boolean };
  flows: {
    stocks: Record<string, { name: string; date: string; close: number; foreign: FlowSide; institution: FlowSide; individual: number; foreignRatio: number | null; foreignRatioPrev: number | null; foreign5d: number; institution5d: number; unit: string }>;
    market: Record<string, MarketFlow>;
    historyDays: number;
  };
  intraday: { items: Record<string, { name: string; latest: IntradayRow; partial: boolean; recent: IntradayRow[]; flagText: string | null; read: string | null }>; basis: string; rule: string };
  rates: {
    threshold: number;
    us10y: { asOf: string; value: number; prev: number; chgBp: number; state: "above" | "below"; distanceBp: number; daysAbove: number; lastCrossUp: string | null; lastCrossDown: string | null; high52w: number; read: string; live?: boolean; liveAt?: string | null } | null;
    /** 스프레드와 같은 날짜·같은 출처의 2년물(label 예: '12/1 재무부 par 수익률') */
    us2y: { asOf: string; value: number; source: string; label?: string } | null;
    /** 같은 날짜(asOf)의 10년물−2년물. 날짜가 다른 값끼리는 빼지 않는다. */
    spread10s2s?: { bp: number; asOf: string; asOf10y: string; asOf2y: string; ten: number; two: number; source: string; label: string; sameDate: boolean; read: string; note?: string };
    policyProxy?: { bill3m: number; billAsOf: string; effr: number; effrAsOf: string; gapBp: number; note: string };
    us10ySource?: string;
  };
  equities?: EquitiesBlock;
  oil:
    | { available: false; reason: string }
    | {
        available: true;
        asOf: string;
        basis?: string;
        moves: Record<string, MoveItem | null>;
        sameDay: Record<string, number | null>;
        shock: boolean;
        spread: number;
        spreadDetail: string[];
        corr20: Record<string, number | null>;
        read: string;
        note: string | null;
        missing: string[];
        ruleText: string;
      };
};

/** 마지막 갱신 후 몇 분이 지났는지(서버 시계 기준 ms 를 받는다). */
export function ageMinutes(data: InsightsData, nowMs: number) {
  return Math.max(0, Math.round((nowMs - data.generatedMs) / 60_000));
}

export const fmtEok = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toLocaleString("ko-KR")}억`;
export const fmtShares = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toLocaleString("ko-KR")}주`;
export const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

export type FlowAlignLabel = "같은 방향" | "엇갈림" | "혼조";

/** 외국인·기관 순매수 배지. 둘 다 플러스이거나 둘 다 마이너스일 때만 같은 방향. 0·결측은 혼조. */
export function foreignInstitutionAlign(
  foreign: number | null | undefined,
  institution: number | null | undefined,
): FlowAlignLabel {
  if (foreign == null || institution == null || !Number.isFinite(foreign) || !Number.isFinite(institution)) return "혼조";
  if (foreign === 0 || institution === 0) return "혼조";
  if ((foreign > 0 && institution > 0) || (foreign < 0 && institution < 0)) return "같은 방향";
  return "엇갈림";
}

const OIL_HINT = /CLcv1|LCOcv1|CL=F|BZ=F|유가|WTI|브렌트/i;
const FX_HINT = /FX_|USDJPY|원\/달러|원\/엔|환율|KRW=X/i;
const RATE_HINT = /재무부|FRED|DGS|DTB|TNX|US10Y|US2Y|연방기금|금리/i;
const FLOW_HINT = /수급|지수수급/;
const KR_HINT = /네이버 일봉|지수일봉|005930|000660/;

/** 인사이트 errors[] 원문(티커·예외명)을 화면용 한국어로 바꾼다. */
export function sanitizeInsightError(raw: string): string {
  const s = raw.trim();
  if (!s) return "일부 해외 지표 지연";
  if (OIL_HINT.test(s)) return "일부 유가 데이터 지연";
  if (FX_HINT.test(s)) return "일부 환율 데이터 지연";
  if (RATE_HINT.test(s)) return "일부 금리 데이터 지연";
  if (FLOW_HINT.test(s)) return "일부 수급 데이터 지연";
  if (KR_HINT.test(s)) return "일부 국내 시세 지연";
  return "일부 해외 지표 지연";
}

export function publicInsightErrors(errors: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of errors) {
    const msg = sanitizeInsightError(raw);
    if (seen.has(msg)) continue;
    seen.add(msg);
    out.push(msg);
  }
  return out;
}

const ym = (iso: string) => `${iso.slice(0, 4)}.${iso.slice(5, 7)}`;
/** '이후 최저' 문구. 자료 시작 이전은 모르므로 '역대 최저'라고 쓰지 않는다. */
export function lowText(low: LowSince | undefined): string | null {
  if (!low) return null;
  if (low.lowestInData) return `자료 시작(${ym(low.dataFrom)}) 이후 최저`;
  if (!low.since) return null;
  return `${low.since.replaceAll("-", ".")} 이후 최저(약 ${Math.round(low.years ?? 0)}년 만)`;
}
export function lowChip(low: LowSince | undefined): string | null {
  if (!low) return null;
  if (low.lowestInData) return `${low.dataFrom.slice(0, 4)}년 이후 최저`;
  return low.since ? `${low.since.slice(0, 4)}년 ${Number(low.since.slice(5, 7))}월 이후 최저` : null;
}

