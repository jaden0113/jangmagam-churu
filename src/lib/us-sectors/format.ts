// 미국장 탭 표시용 순수 함수(서버·클라이언트·테스트 공용).
import type { UsSectorCount, UsSectorsData } from "./types.ts";

export const FALLBACK_SECTOR = "기타";

/** 섹터 색. 칩은 이 색을 반투명 배경으로 깔고 글자는 기본 글자색이라 다크·밝게 모두 대비가 AA 이상이다. */
export const SECTOR_COLORS: Record<string, string> = {
  반도체: "#d9b24c",
  소프트웨어: "#5fbf9b",
  바이오: "#a98fd8",
  제약: "#8f9ce0",
  헬스케어: "#58b6ad",
  "자동차·부품": "#b5d16a",
  "우주항공·방산": "#46a9b8",
  경기소비재: "#e79a6b",
  필수소비재: "#d7bf5e",
  "컴퓨터·하드웨어": "#7684dc",
  전자부품: "#83aee8",
  통신장비: "#9aa894",
  보안: "#e48fb0",
  IT서비스: "#5aa7c9",
  "인터넷·플랫폼": "#4f95e0",
  "미디어·엔터": "#d77fb8",
  통신: "#8a9cb0",
  "전력·전기장비": "#e0b55a",
  기술: "#6f98d6",
  금융: "#e5a64b",
  에너지: "#c49268",
  유틸리티: "#9ccc65",
  "리츠·부동산": "#b39b8e",
  소재: "#a1887f",
  산업재: "#9aa0a8",
  지수: "#c387d4",
  해외지수: "#b07cc6",
  테마: "#7fc6c0",
  "2차전지": "#8bc34a",
  가상자산: "#eea24a",
  원자재: "#c8b89a",
  채권: "#78c0e8",
  변동성: "#e08a8a",
  [FALLBACK_SECTOR]: "#8a8f98",
};

export function sectorColor(sector: string) {
  return SECTOR_COLORS[sector] ?? SECTOR_COLORS[FALLBACK_SECTOR];
}

/** 원화 거래대금: 1조 이상은 소수 한 자리 '조', 그 아래는 반올림한 '억'(천 단위 쉼표). */
export function fmtKrwBig(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return "-";
  if (value >= 1e12) {
    const jo = value / 1e12;
    return `${jo >= 100 ? Math.round(jo).toLocaleString("ko-KR") : jo.toFixed(1)}조`;
  }
  const eok = Math.round(value / 1e8);
  if (eok >= 10_000) return "1.0조";
  return `${Math.max(eok, 1).toLocaleString("ko-KR")}억`;
}

/** 등락률: 부호 + 소수 digits 자리 + %. */
export function fmtUsPct(value: number, digits = 1) {
  if (!Number.isFinite(value)) return "-";
  const fixed = Math.abs(value).toFixed(digits);
  const zero = Number(fixed) === 0;
  const sign = zero ? "" : value > 0 ? "+" : "-";
  return `${sign}${fixed}%`;
}

/** 현재가($): 1달러 미만은 소수 4자리, 그 밖에는 항상 소수 2자리. */
export function fmtUsd(value: number) {
  if (!Number.isFinite(value)) return "-";
  if (value < 1) {
    return `$${value.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`;
  }
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** 달러 거래대금: 10억 이상은 $12.3B, 그 아래는 $50.0M. */
export function fmtUsdBig(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return "-";
  if (value >= 1e9) return `$${(value / 1e9).toFixed(1)}B`;
  if (value >= 1e6) return `$${(value / 1e6).toFixed(1)}M`;
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

const ETF_TICKERS = new Set(["SOXL", "SOXS", "TQQQ", "SQQQ", "SPXL", "SPXS", "UPRO", "SPXU", "QLD", "PSQ", "SSO", "SDS", "SH", "TNA", "TZA"]);
const ETF_NAME = /ETF|레버리지|인버스|2배|3배|숏|Bull|Bear|Ultra|Daily/i;

/** JSON isEtf 가 있으면 그 값을 쓰고, 없으면 이름·티커 패턴으로 ETF·레버리지를 가린다. */
export function isEtfOrLeverage(row: { isEtf?: boolean; symbol: string; name: string; nameEn?: string }) {
  if (typeof row.isEtf === "boolean") return row.isEtf;
  return ETF_TICKERS.has(row.symbol.toUpperCase()) || ETF_NAME.test(row.name) || ETF_NAME.test(row.nameEn ?? "");
}

/** "MM/DD HH:MM" (KST). ISO 문자열의 시각을 서울 시간으로 바꿔 적는다. */
export function kstStamp(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Seoul",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("month")}/${get("day")} ${get("hour")}:${get("minute")}`;
}

/** 누적바·범례용 개수(파일의 sectors 를 그대로 믿지 않고 항목에서 다시 센다). 많은 순, 같으면 먼저 나온 순. */
export function countSectors(items: readonly { sector: string }[]): UsSectorCount[] {
  const order = new Map<string, number>();
  const counts = new Map<string, number>();
  items.forEach((item, i) => {
    if (!order.has(item.sector)) order.set(item.sector, i);
    counts.set(item.sector, (counts.get(item.sector) ?? 0) + 1);
  });
  return [...counts.keys()]
    .sort((a, b) => counts.get(b)! - counts.get(a)! || order.get(a)! - order.get(b)!)
    .map((sector) => ({ sector, count: counts.get(sector)! }));
}

/** 범례 문구: "반도체 7 · 소프트웨어 2". */
export function legendText(counts: readonly UsSectorCount[]) {
  return counts.map((c) => `${c.sector} ${c.count}`).join(" · ");
}

/** 2열 순위표: 왼쪽 1~절반, 오른쪽 나머지. */
export function splitColumns<T>(items: readonly T[]): [T[], T[]] {
  const half = Math.ceil(items.length / 2);
  return [items.slice(0, half), items.slice(half)];
}

/**
 * 섹터 등락 막대. 0 기준선 위치(0~1)와 각 막대의 시작·폭(0~1).
 * 하락이 없으면 기준선은 왼쪽 끝, 하락은 기준선에서 왼쪽으로 뻗는다.
 */
export function divergingBars(values: readonly number[]) {
  const maxPos = Math.max(0, ...values.filter(Number.isFinite));
  const maxNeg = Math.max(0, ...values.filter(Number.isFinite).map((v) => -v));
  const span = maxPos + maxNeg || 1;
  const zero = maxNeg / span;
  const bars = values.map((v) => {
    if (!Number.isFinite(v) || v === 0) return { left: zero, width: 0, up: v > 0 };
    const width = Math.abs(v) / span;
    return v > 0 ? { left: zero, width, up: true } : { left: zero - width, width, up: false };
  });
  return { zero, bars };
}

/**
 * 07:00 KST 갱신이 볼 미국 세션: KST 날짜의 전날(뉴욕 날짜).
 * 그날이 미국 휴장일(주말 포함)이면 skip 에 사유를 담는다.
 */
export function usSessionForKstRun(kstDate: string, usHoliday: (ymd: string) => string | null) {
  const [y, m, d] = kstDate.split("-").map(Number);
  const session = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  return { session, skip: usHoliday(session) };
}

/** 일봉 종가가 비어(야후 지연) 장 마감 직전 가격으로 채운 종목이 있는 세션에 붙는 안내. 360px 에서도 한 줄. */
export const INTRADAY_NOTE = "일부 종가는 장 마감 직전 가격";
/** 받은 종목의 종가가 모두 장 마감 직전 가격일 때. */
export const INTRADAY_NOTE_ALL = "종가는 장 마감 직전 가격 기준";

/**
 * 장중 종가 안내 문구. 없으면 null, 받은 종목 중 일부만 장중 종가면 INTRADAY_NOTE, 전부면 INTRADAY_NOTE_ALL.
 * universe.intradayClose 가 없는 옛 파일은 목록 행의 closeSource 로만 판단한다(일부로 봄).
 */
export function intradayNote(data: Pick<UsSectorsData, "universe" | "valueTop" | "gainers" | "sectorEtfs">): string | null {
  const count = data.universe?.intradayClose;
  const received = data.universe?.received ?? 0;
  if (typeof count === "number") {
    if (count <= 0) return null;
    return received > 0 && count >= received ? INTRADAY_NOTE_ALL : INTRADAY_NOTE;
  }
  const any = [...(data.valueTop?.items ?? []), ...(data.gainers?.items ?? []), ...(data.sectorEtfs?.items ?? [])].some((row) => row.closeSource === "intraday");
  return any ? INTRADAY_NOTE : null;
}

