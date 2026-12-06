// Popular tickers so people can type a Korean name or a bare code.
export const KR_NAMES: Record<string, string> = {
  "005930": "삼성전자",
  "000660": "SK하이닉스",
  "373220": "LG에너지솔루션",
  "207940": "삼성바이오로직스",
  "005380": "현대차",
  "000270": "기아",
  "035420": "NAVER",
  "035720": "카카오",
  "068270": "셀트리온",
  "005490": "POSCO홀딩스",
  "051910": "LG화학",
  "006400": "삼성SDI",
  "012330": "현대모비스",
  "105560": "KB금융",
  "055550": "신한지주",
  "003670": "포스코퓨처엠",
  "247540": "에코프로비엠",
  "086520": "에코프로",
  "069500": "KODEX 200",
  "360750": "TIGER 미국S&P500",
  "133690": "TIGER 미국나스닥100",
};

export const US_NAMES: Record<string, string> = {
  NVDA: "엔비디아",
  AAPL: "애플",
  MSFT: "마이크로소프트",
  GOOGL: "알파벳(구글)",
  AMZN: "아마존",
  META: "메타",
  TSLA: "테슬라",
  TSM: "TSMC",
  AVGO: "브로드컴",
  AMD: "AMD",
  QQQ: "인베스코 QQQ",
  SPY: "SPDR S&P500",
  VOO: "뱅가드 S&P500",
};

const ALIASES: Record<string, string> = {
  삼성전자: "005930",
  삼전: "005930",
  하이닉스: "000660",
  sk하이닉스: "000660",
  에스케이하이닉스: "000660",
  네이버: "035420",
  카카오: "035720",
  현대차: "005380",
  현대자동차: "005380",
  기아: "000270",
  셀트리온: "068270",
  엔비디아: "NVDA",
  애플: "AAPL",
  테슬라: "TSLA",
  마이크로소프트: "MSFT",
  구글: "GOOGL",
  알파벳: "GOOGL",
  아마존: "AMZN",
  메타: "META",
  티에스엠씨: "TSM",
};

export function resolveAlias(input: string) {
  const key = input.trim().replace(/\s+/g, "").toLowerCase();
  return ALIASES[key] ?? input.trim();
}

export function knownName(symbol: string) {
  const base = symbol.replace(/\.(KS|KQ)$/i, "");
  return KR_NAMES[base] ?? US_NAMES[base.toUpperCase()] ?? null;
}
