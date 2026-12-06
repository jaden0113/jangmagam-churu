// 규칙 기반 '오늘의 매매 전략'. 투자 권유가 아니라 아래 규칙을 기계적으로 적용한 결과입니다.
import type { Indicators } from "./indicators";

export type Action = "watch" | "buy" | "sell" | "stop";

export type Plan = {
  action: Action;
  label: string;
  /** 진입 구간(낮은 가격, 높은 가격). 관망일 때도 눌림 대기 가격을 보여 줄 수 있다. */
  entry: [number, number] | null;
  target: number | null;
  stop: number | null;
  /** (목표-진입)/(진입-손절) */
  rr: number | null;
  score: number;
  /** 한 줄 근거(숫자 포함) */
  rationale: string;
  /** 점수에 쓴 조건들 */
  signals: { text: string; score: number }[];
};

export type Position = { qty: number; avgPrice: number } | null;

/** 화면의 '규칙 보기'에 그대로 보여 주는 설명. 코드와 같은 기준입니다. */
export const RULES: string[] = [
  "추세: 현재가가 20일선 위이면 +1, 20일선>60일선까지 만족하면 +2 / 20일선 아래이면 -1, 20일선<60일선까지 만족하면 -2",
  "RSI(14): 30 미만 +1(과매도) · 70 이상 -1 · 80 이상 -2(과열)",
  "볼린저(20,2) %B: 0.05 미만 +1(하단 근접) · 0.95 초과 -1(상단 과열)",
  "점수 +2 이상이고 RSI 70 미만 → 분할매수 후보 / 보유 종목은 -2 이하 또는 RSI 75 이상이면 분할매도 검토, 미보유 종목은 매수 보류 / 그 사이 → 관망",
  "진입가: 현재가와 1차 지지(S1·20일선 중 현재가 아래 가장 가까운 값) 사이를 나눠서. 손절가: 진입 평균가 - 1.5×ATR(14)",
  "목표가: 진입가보다 1×ATR 이상 위에 있는 가장 가까운 저항(R1·볼린저 상단·R2·20일 고점), 없으면 진입가+3×ATR. 손익비(목표-진입 ÷ 진입-손절)가 1.2 미만이면 관망으로 낮춥니다",
  "보유 종목: 20일선·60일선을 모두 이탈하고 점수 -3 이하이거나 평균단가 대비 -8% 이하이면 손절 검토",
  "종가 기준 20일 이동평균 등 모든 지표는 일봉(수정 전 종가: 한국 종목은 네이버 금융, 그 외 Yahoo Finance)과 현재가로 계산하며 거래 수수료·세금은 반영하지 않습니다",
];

type Out = Plan;

/** 이 값 미만이면 점수가 좋아도 관망으로 낮춘다. */
export const MIN_RR = 1.2;

/** 한국 주식 호가 단위(2023 기준). */
function krTick(price: number) {
  if (price < 2000) return 1;
  if (price < 5000) return 5;
  if (price < 20000) return 10;
  if (price < 50000) return 50;
  if (price < 200000) return 100;
  if (price < 500000) return 500;
  return 1000;
}

function round(value: number, price: number, krw = true) {
  if (!krw) return Math.round(value * 100) / 100;
  const tick = krTick(price);
  return Math.round(value / tick) * tick;
}

export function buildPlan(ind: Indicators, position: Position, krw = true): Out {
  const p = ind.price;
  const signals: { text: string; score: number }[] = [];
  let score = 0;
  const add = (text: string, s: number) => {
    signals.push({ text, score: s });
    score += s;
  };
  if (ind.ma20 !== null) {
    const gap = ((p / ind.ma20 - 1) * 100).toFixed(1);
    if (p > ind.ma20 && ind.ma60 !== null && ind.ma20 > ind.ma60) add(`20일선 위(${Number(gap) >= 0 ? "+" : ""}${gap}%), 20일선>60일선 정배열`, 2);
    else if (p > ind.ma20) add(`20일선 위(+${gap}%)`, 1);
    else if (ind.ma60 !== null && ind.ma20 < ind.ma60) add(`20일선 아래(${gap}%), 20일선<60일선 역배열`, -2);
    else add(`20일선 아래(${gap}%)`, -1);
  }
  if (ind.rsi14 !== null) {
    const r = ind.rsi14.toFixed(0);
    if (ind.rsi14 < 30) add(`RSI ${r} 과매도`, 1);
    else if (ind.rsi14 >= 80) add(`RSI ${r} 과열`, -2);
    else if (ind.rsi14 >= 70) add(`RSI ${r} 과열 구간`, -1);
  }
  if (ind.pctB !== null) {
    if (ind.pctB < 0.05) add("볼린저 하단 근접", 1);
    else if (ind.pctB > 0.95) add("볼린저 상단 돌파·근접", -1);
  }

  const atr = ind.atr14;
  const supports = [ind.s1, ind.ma20].filter((v): v is number => v !== null && v < p);
  const s1 = supports.length ? Math.max(...supports) : null;
  const entryLow = s1 !== null && atr !== null ? Math.max(s1, p - 1.2 * atr) : p;
  let entry: [number, number] | null = atr !== null ? [round(entryLow, p, krw), round(p, p, krw)] : null;
  const entryAvg = entry ? (entry[0] + entry[1]) / 2 : p;
  let stop: number | null = atr !== null ? entryAvg - 1.5 * atr : null;
  let target: number | null = null;
  let noResistance = false;
  if (atr !== null) {
    // 진입가보다 1×ATR 이상 위에 있는 가장 가까운 저항(R1·볼린저 상단·R2·20일 고점). 없으면 돌파 구간으로 보고 3×ATR.
    const above = [ind.r1, ind.bbUpper, ind.r2, ind.high20]
      .filter((v): v is number => v !== null && v >= entryAvg + atr)
      .sort((a, b) => a - b);
    if (above.length) target = above[0];
    else {
      target = entryAvg + 3 * atr;
      noResistance = true;
    }
  }
  let rr: number | null = null;
  if (target !== null && stop !== null && entryAvg > stop) rr = (target - entryAvg) / (entryAvg - stop);

  let action: Action = "watch";
  let label = "관망";
  let rationale = "";
  const pnlPct = position ? (p / position.avgPrice - 1) * 100 : null;
  const top = signals.slice().sort((a, b) => Math.abs(b.score) - Math.abs(a.score)).map((s) => s.text);
  const why = top.slice(0, 2).join(", ");

  const broken = ind.ma20 !== null && ind.ma60 !== null && p < ind.ma20 && p < ind.ma60;
  if (position && ((broken && score <= -3) || (pnlPct !== null && pnlPct <= -8))) {
    action = "stop";
    label = "손절 검토";
    entry = null;
    target = null;
    rr = null;
    stop = p;
    rationale =
      pnlPct !== null && pnlPct <= -8
        ? `평균단가 대비 ${pnlPct.toFixed(1)}%로 -8% 기준 이하. ${why || "추세 약화"}`
        : `20·60일선 모두 이탈, 점수 ${score}. ${why}`;
  } else if (position && (score <= -2 || (ind.rsi14 !== null && ind.rsi14 >= 75))) {
    action = "sell";
    label = ind.rsi14 !== null && ind.rsi14 >= 75 ? "분할매도(과열)" : "분할매도 검토";
    entry = null;
    rr = null;
    target = null;
    stop = ind.s1 !== null && ind.s1 < p ? ind.s1 : null;
    rationale = `${why || "과열·약세"} → 일부 비중 축소를 고려${stop ? `, 1차 지지 ${fmt(round(stop, p, krw), krw)} 이탈 시 추가 축소` : ""}`;
  } else if (!position && (score <= -2 || (ind.rsi14 !== null && ind.rsi14 >= 75))) {
    label = ind.rsi14 !== null && ind.rsi14 >= 75 ? "추격매수 금지" : "매수 보류";
    entry = null;
    target = null;
    stop = null;
    rr = null;
    rationale = `${why || "과열·약세"} → 신규 진입은 추세가 돌아설 때까지 대기`;
  } else if (score >= 2 && !(ind.rsi14 !== null && ind.rsi14 >= 70)) {
    if (rr !== null && rr >= MIN_RR) {
      action = "buy";
      label = position ? "분할매수(추가)" : "분할매수";
      rationale = `${why} → 손익비 ${rr.toFixed(1)} : 1${noResistance ? " (위에 저항 없음, 목표는 3×ATR)" : ""}`;
    } else {
      label = "관망(손익비 부족)";
      rationale = `${why}. 다만 손익비 ${rr !== null ? rr.toFixed(1) : "-"} : 1 로 기준(${MIN_RR}) 미달`;
      entry = s1 !== null ? [round(s1 - (atr ?? 0) * 0.2, p, krw), round(s1, p, krw)] : entry;
    }
  } else {
    label = "관망";
    rationale = why ? `${why} → 방향성 약함, 신호 대기` : "뚜렷한 신호 없음, 신호 대기";
    entry = null;
    target = null;
    stop = null;
    rr = null;
    if (score >= 1 && s1 !== null) {
      entry = [round(s1 - (atr ?? 0) * 0.2, p, krw), round(s1, p, krw)];
      rationale += ` · 눌림 시 ${fmt(round(s1, p, krw), krw)} 부근 관찰`;
    }
  }
  return {
    action,
    label,
    entry,
    target: target !== null ? round(target, p, krw) : null,
    stop: stop !== null ? round(stop, p, krw) : null,
    rr: rr !== null ? Math.round(rr * 10) / 10 : null,
    score,
    rationale,
    signals,
  };
}

function fmt(value: number, krw: boolean) {
  return krw ? `${Math.round(value).toLocaleString("ko-KR")}원` : `$${value.toFixed(2)}`;
}
