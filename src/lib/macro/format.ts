// 화면(클라이언트)에서도 쓰는 순수 타입·서식 함수. node:fs 를 쓰지 않는다.
export type MacroMetric = {
  key: string;
  label: string;
  unit: string;
  decimals: number;
  consensus: number | null;
  previous: number | null;
  actual: number | null;
  surprise: number | null;
  verdict: "상회" | "하회" | "부합" | null;
};

export type ReactionItem = {
  key: string;
  label: string;
  kind: "yield" | "pct" | "krw";
  m30: { delta: number; unit: string; pct?: number; after: number; elapsedMin: number; complete: boolean } | null;
  day: { delta: number; unit: string; pct?: number; close: number; source?: string } | null;
};

export type MacroEvent = {
  id: string;
  type: "FOMC" | "EMP" | "CPI" | "PPI" | "JOLTS" | "ISM_M" | "ISM_S";
  name: string;
  importance: "높음" | "보통";
  ref: string;
  releaseEt: string;
  releaseKst: string;
  releaseMs: number;
  /** upcoming 예정 · pending 발표됨, 실제치 집계 대기 · released 실제치 있음 · released_no_actual 실제치 확인 불가(ISM) */
  status: "upcoming" | "pending" | "released" | "released_no_actual";
  consensusAvailable: boolean;
  metrics: MacroMetric[];
  reaction: { basis: string; items: ReactionItem[] } | null;
  notes: string[];
};

export type MacroData = {
  version: number;
  generatedAt: string;
  generatedMs: number;
  sources: { schedule: string; consensus: string; actual: string; reaction: string };
  notes: string[];
  events: MacroEvent[];
};

const KO_DAY = ["일", "월", "화", "수", "목", "금", "토"];

/** 'M/D(요) HH:MM' (KST) */
export function kstLabel(ms: number) {
  const k = new Date(ms + 9 * 3600 * 1000);
  const hh = String(k.getUTCHours()).padStart(2, "0");
  const mm = String(k.getUTCMinutes()).padStart(2, "0");
  return `${k.getUTCMonth() + 1}/${k.getUTCDate()}(${KO_DAY[k.getUTCDay()]}) ${hh}:${mm}`;
}

export function fmtMetric(value: number | null, m: Pick<MacroMetric, "decimals" | "unit">, signed = false) {
  if (value === null || !Number.isFinite(value)) return null;
  const text = Math.abs(value).toLocaleString("ko-KR", { minimumFractionDigits: m.decimals, maximumFractionDigits: m.decimals });
  const sign = value < 0 ? "-" : signed && value > 0 ? "+" : "";
  const unit = m.unit === "%" ? "%" : m.unit ? ` ${m.unit}` : "";
  return `${sign}${text}${unit}`;
}

/** 아직 발표 전인 가장 가까운 이벤트와, 가장 최근에 발표된 이벤트. */
export function pickNextAndLast(events: MacroEvent[], nowMs: number) {
  const sorted = [...events].sort((a, b) => a.releaseMs - b.releaseMs);
  const next = sorted.find((e) => e.releaseMs > nowMs) ?? null;
  const past = sorted.filter((e) => e.releaseMs <= nowMs);
  const last = past.length ? past[past.length - 1] : null;
  return { next, last };
}

/** 이 이벤트의 상태를 현재 시각으로 다시 판단(파일이 오래됐을 때 '예정'이 계속 보이지 않게). */
export function liveStatus(e: MacroEvent, nowMs: number): MacroEvent["status"] {
  if (e.releaseMs > nowMs) return "upcoming";
  return e.status === "upcoming" ? "pending" : e.status;
}

