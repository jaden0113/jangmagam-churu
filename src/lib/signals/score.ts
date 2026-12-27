// 전략 신호 적중 판정(순수 함수). 의존성 없음 → scripts/test-market.ts 에서 테스트.
export type SignalAct = "buy" | "sell" | "stop" | "watch";

export type SignalRecord = {
  t: string;
  sym: string;
  name: string;
  mkt: "KR" | "US";
  /** 신호가 나온 시장의 현지 날짜 YYYY-MM-DD */
  day: string;
  act: SignalAct;
  label: string;
  price: number;
  cur: "KRW" | "USD";
  held: boolean;
  score: number;
  atrPct: number | null;
  entry: [number, number] | null;
  target: number | null;
  stop: number | null;
};

export type DayBar = { day: string; c: number };

export const HORIZONS = [1, 5, 20] as const;
export type Horizon = (typeof HORIZONS)[number];

export type Outcome = { ret: number; hit: boolean; day: string };

/** 화면용 적중 조건. 판정은 scoreOne 과 같고, 문구만 만든다. */
export function hitRuleText(act: SignalAct, atrPct: number | null, horizon: number) {
  if (act === "buy") return "기준가보다 오르면 적중";
  if (act === "sell" || act === "stop") return "기준가보다 내리면 적중";
  const band = (atrPct ?? 2) * Math.sqrt(horizon);
  return `±${band.toFixed(1)}% 이내면 적중`;
}

/** 요약 표 행 아래 보조 설명. 매수 보류는 action 이 watch 라 관망 행에 묶인다. */
export const ACT_HINT: Record<SignalAct, string> = {
  buy: "기준가보다 오르면 적중",
  sell: "기준가보다 내리면 적중",
  stop: "기준가보다 내리면 적중",
  watch: "매수 보류 포함. |등락|이 ATR%×√기간 이내면 적중",
};

/** 판정 규칙(화면에도 그대로 적는다). */
export const SCORING_RULES = [
  "기준가는 신호가 나온 순간의 현재가입니다. 1·5·20거래일 뒤의 종가와 비교합니다. 화면의 1일 뒤·5일 뒤·20일 뒤는 거래일 기준이며, 그날 장이 끝난 뒤에 판정합니다.",
  "분할매수 후보: 기준가보다 올랐으면 적중합니다.",
  "분할매도 검토·손절 검토: 기준가보다 내렸으면 적중합니다. 팔거나 손절한 뒤 가격이 더 떨어졌다는 뜻입니다.",
  "관망: 기준가 대비 등락 폭이 평소 변동 이내이면 적중합니다. 평소 변동은 ATR14 % × √기간이며, ATR이 없으면 2%를 씁니다.",
  "목록의 매수 보류·추격매수 금지·관망(손익비 부족)은 요약 표의 관망 행에 합칩니다. 채점할 때 관망과 같은 종류로 묶이기 때문입니다. 관망은 방향이 약해 신호를 기다릴 때이고, 매수 보류는 미보유 종목이 약세이거나 RSI 75 이상이라 신규 진입을 미룰 때입니다.",
  "수수료·세금·슬리피지는 반영하지 않습니다. 같은 날 같은 신호는 하루 한 번만 기록해 중복으로 부풀리지 않습니다.",
];

/** 신호일 봉의 위치. 신호일 봉이 없으면(휴장 등) 그 날짜 이전의 마지막 봉. */
export function indexOfDay(bars: DayBar[], day: string): number {
  let idx = -1;
  for (let i = 0; i < bars.length; i += 1) {
    if (bars[i].day <= day) idx = i;
    else break;
  }
  return idx;
}

export function scoreOne(rec: SignalRecord, bars: DayBar[], h: number, todayLocal: string): Outcome | null {
  const i = indexOfDay(bars, rec.day);
  if (i < 0 || rec.price <= 0) return null;
  const target = bars[i + h];
  if (!target || target.day >= todayLocal) return null; // 아직 그 날이 안 끝났거나 오지 않음
  const ret = (target.c / rec.price - 1) * 100;
  let hit: boolean;
  if (rec.act === "buy") hit = ret > 0;
  else if (rec.act === "sell" || rec.act === "stop") hit = ret < 0;
  else hit = Math.abs(ret) <= (rec.atrPct ?? 2) * Math.sqrt(h);
  return { ret, hit, day: target.day };
}

export type Cell = { n: number; hits: number; rate: number | null; avgRet: number | null };

export type Accuracy = {
  total: number;
  since: string | null;
  cells: Record<SignalAct, Record<number, Cell>>;
  /** 모든 신호 기준: 같은 기간 뒤 기준가보다 오른 비율(운으로 맞는 정도를 가늠하는 참고값) */
  baseUp: Record<number, { n: number; up: number; rate: number | null }>;
  recent: { rec: SignalRecord; outcomes: Record<number, Outcome | null> }[];
};

const ACTS: SignalAct[] = ["buy", "sell", "stop", "watch"];

export function summarize(
  records: SignalRecord[],
  barsOf: (symbol: string) => DayBar[] | null,
  todayOf: (mkt: "KR" | "US") => string,
  recentCount = 30,
): Accuracy {
  const cells = {} as Accuracy["cells"];
  for (const a of ACTS) {
    cells[a] = {};
    for (const h of HORIZONS) cells[a][h] = { n: 0, hits: 0, rate: null, avgRet: null };
  }
  const baseUp: Accuracy["baseUp"] = {};
  for (const h of HORIZONS) baseUp[h] = { n: 0, up: 0, rate: null };
  const sums: Record<string, number> = {};
  const recent: Accuracy["recent"] = [];
  for (const rec of records) {
    const bars = barsOf(rec.sym);
    const outcomes: Record<number, Outcome | null> = {};
    for (const h of HORIZONS) {
      const o = bars ? scoreOne(rec, bars, h, todayOf(rec.mkt)) : null;
      outcomes[h] = o;
      if (!o) continue;
      const cell = cells[rec.act][h];
      cell.n += 1;
      if (o.hit) cell.hits += 1;
      sums[`${rec.act}:${h}`] = (sums[`${rec.act}:${h}`] ?? 0) + o.ret;
      baseUp[h].n += 1;
      if (o.ret > 0) baseUp[h].up += 1;
    }
    recent.push({ rec, outcomes });
  }
  for (const a of ACTS) {
    for (const h of HORIZONS) {
      const c = cells[a][h];
      c.rate = c.n ? (c.hits / c.n) * 100 : null;
      c.avgRet = c.n ? (sums[`${a}:${h}`] ?? 0) / c.n : null;
    }
  }
  for (const h of HORIZONS) baseUp[h].rate = baseUp[h].n ? (baseUp[h].up / baseUp[h].n) * 100 : null;
  recent.sort((a, b) => (a.rec.t < b.rec.t ? 1 : -1));
  return { total: records.length, since: records.length ? records[0].t : null, cells, baseUp, recent: recent.slice(0, recentCount) };
}

/** 같은 종목의 직전 기록과 비교해 새로 남길지: 처음이거나, 신호가 바뀌었거나, 날짜가 바뀌었을 때. */
export function shouldLog(prev: Pick<SignalRecord, "act" | "day"> | undefined, act: SignalAct, day: string) {
  return !prev || prev.act !== act || prev.day !== day;
}
