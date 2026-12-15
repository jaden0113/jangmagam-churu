// pipeline/us_sectors.py 가 쓰는 us-sectors/YYYY-MM-DD.json 의 모양.
export type UsSectorCount = { sector: string; count: number };

export type UsStockRow = {
  rank: number;
  symbol: string;
  /** 한글 이름(매핑이 없으면 영문 이름) */
  name: string;
  nameEn: string;
  hasKo: boolean;
  /** 한글 섹터(매핑이 없으면 "기타") */
  sector: string;
  mapped: boolean;
  close: number;
  prevClose: number;
  changePct: number;
  volume: number;
  valueUsd: number;
  valueKrw: number | null;
  isEtf: boolean;
  /** "intraday" = 일봉 종가가 비어 장 마감 직전(정규장 마지막 장중 봉) 가격으로 채운 종목. 없으면 일봉 종가. */
  closeSource?: "intraday";
};

export type UsSectorEtfRow = { rank: number; symbol: string; name: string; close: number; prevClose: number; changePct: number; closeSource?: "intraday" };

export type UsSectorsData = {
  version: number;
  /** "close" = 미국장 마감 확정. 나중에 장중 스냅샷은 "intraday" 로 같은 형식에 넣는다. */
  kind: "close" | "intraday";
  status: string;
  /** 미국(뉴욕) 세션 날짜 */
  session: string;
  /** 기준 시각(KST ISO) */
  asOf: string;
  generatedAt: string;
  earlyClose: string | null;
  source: string;
  fx: { rate: number; source: string; date: string; provisional: boolean } | null;
  universe: { total: number; received: number; missing: number; missingSample: string[]; /** 종가를 장 마감 직전 가격으로 채운 종목 수(v19.1~, 없으면 0) */ intradayClose?: number };
  valueTop: { basis: string; items: UsStockRow[]; sectors: UsSectorCount[] };
  gainers: { basis: string; minValueUsd: number; items: UsStockRow[]; sectors: UsSectorCount[] };
  sectorEtfs: { basis: string; items: UsSectorEtfRow[]; missing: string[] };
  unmapped: string[];
};
