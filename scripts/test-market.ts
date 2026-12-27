// 실행: node scripts/test-market.ts  (Node 22.18+/24 의 타입 제거 실행)
import assert from "node:assert/strict";
import { atr, bollinger, computeIndicators, pivots, rsi, sma } from "../src/lib/market/indicators.ts";
import type { Bar } from "../src/lib/market/indicators.ts";
import { buildPlan } from "../src/lib/market/strategy.ts";

assert.equal(sma([1, 2, 3, 4, 5], 5), 3);
assert.equal(sma([1, 2], 5), null);
// 계속 오르기만 하면 RSI 100, 계속 내리면 0
assert.equal(rsi(Array.from({ length: 30 }, (_, i) => i + 1)), 100);
assert.equal(rsi(Array.from({ length: 30 }, (_, i) => 30 - i)), 0);
// 교과서 예제(Wilder 14일) 근처 값
const wilder = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28];
assert.ok(Math.abs((rsi(wilder, 14) ?? 0) - 70.46) < 0.6);
const bb = bollinger([10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10]);
assert.deepEqual(bb, { mid: 10, upper: 10, lower: 10 });
const piv = pivots(110, 90, 100);
assert.equal(piv.pivot, 100);
assert.equal(piv.r1, 110);
assert.equal(piv.s1, 90);
assert.equal(piv.r2, 120);

function series(n: number, f: (i: number) => number, vol = 1000): Bar[] {
  return Array.from({ length: n }, (_, i) => {
    const c = f(i);
    return { t: i * 86400, o: c, h: c * 1.01, l: c * 0.99, c, v: vol };
  });
}
const up = series(80, (i) => 100 + i * 0.5 + (i % 3 === 0 ? -1.5 : 0.8));
const ind = computeIndicators(up, null, false);
assert.ok(ind && ind.ma5 && ind.ma20 && ind.ma60 && ind.rsi14 !== null && ind.atr14);
assert.ok(ind.ma20 > ind.ma60);
assert.ok(atr(up, 14)! > 0);

// 오늘 봉이 있을 때 전일 고저가 피벗에 쓰인다
const withToday = series(80, (i) => 100 + i);
const t = computeIndicators(withToday, 200, true)!;
assert.equal(t.prevHigh, withToday[78].h);
assert.equal(t.price, 200);
assert.ok(t.volRatio !== null && Math.abs(t.volRatio - 1) < 1e-9);

// 강한 상승 + 과열이면 매수가 아니다
const hot = computeIndicators(series(80, (i) => 100 * 1.02 ** i), null, false)!;
const hotPlan = buildPlan(hot, null);
assert.notEqual(hotPlan.action, "buy");
// 보유 종목이 -8% 이하이면 손절 검토
const drop = computeIndicators(series(80, (i) => 200 - i * 1.2), null, false)!;
const stopPlan = buildPlan(drop, { qty: 1, avgPrice: drop.price / 0.85 });
assert.equal(stopPlan.action, "stop");
// 완만한 상승 눌림은 손익비 계산이 일관된다
const calm = computeIndicators(series(80, (i) => 100 + i * 0.3 + Math.sin(i / 3) * 2), null, false)!;
const plan = buildPlan(calm, null);
if (plan.rr !== null && plan.entry && plan.stop && plan.target) {
  const avg = (plan.entry[0] + plan.entry[1]) / 2;
  assert.ok(Math.abs((plan.target - avg) / (avg - plan.stop) - plan.rr) < 0.15);
}
// 매수 신호가 실제로 나올 수 있어야 한다(손익비 구조가 항상 1.5 미만이면 규칙이 죽은 것)
let seed = 12345;
const rand = () => {
  // mulberry32: 같은 숫자열을 항상 만든다
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
let buys = 0;
for (let k = 0; k < 4000; k += 1) {
  let c = 50000;
  const bars = Array.from({ length: 120 }, (_, i) => {
    c *= 1 + 0.001 + (rand() - 0.5) * 0.03;
    return { t: i, o: c, h: c * 1.012, l: c * 0.988, c, v: 1000 };
  });
  const p = buildPlan(computeIndicators(bars, null, false)!, null);
  if (p.action === "buy") {
    buys += 1;
    assert.ok(p.rr !== null && p.rr >= 1.2 && p.stop! < p.entry![0] && p.target! > p.entry![1]);
  }
}
assert.ok(buys > 0, "분할매수 신호가 한 번도 나오지 않음");
console.log("market tests ok", buys);

// ---- 휴장일 · 장 상태 ----
import { krHoliday, nextKrTradingDay, usEarlyClose, usHoliday } from "../src/lib/market/calendar.ts";
import { krSession, usSession } from "../src/lib/market/session.ts";

assert.equal(krHoliday("2026-12-25"), "성탄절");
assert.equal(krHoliday("2026-12-31"), "연말 휴장");
assert.equal(krHoliday("2026-11-28"), "주말");
assert.equal(krHoliday("2026-11-30"), null);
assert.equal(nextKrTradingDay("2026-02-13"), "2026-02-19"); // 설 연휴(2/16~18) 건너뜀
assert.equal(nextKrTradingDay("2026-12-30"), "2027-01-04");
assert.equal(krHoliday("2027-05-03"), null); // 공지 전 불확실한 날짜는 거래일로 둠
assert.equal(usHoliday("2026-11-26"), "추수감사절");
assert.equal(usEarlyClose("2026-11-27"), "추수감사절 다음날");

// 2026-12-25(금) 오전 10시(KST) = 성탄절 휴장
const xmas = krSession(new Date("2026-12-25T01:00:00Z"));
assert.equal(xmas.state, "holiday");
assert.equal(xmas.label, "휴장(성탄절)");
assert.equal(xmas.open, false);
assert.match(xmas.detail, /12\/28\(월\)/);
// 평일 정상 거래일 10시(KST)는 정규장
assert.equal(krSession(new Date("2026-11-30T01:00:00Z")).state, "regular");
// 주말
assert.equal(krSession(new Date("2026-11-28T01:00:00Z")).state, "weekend");
// 설날 연휴 중
assert.equal(krSession(new Date("2026-02-17T01:00:00Z")).label, "휴장(설날)");
// 미국 추수감사절(2026-11-26 목) 현지 정오 = 휴장
const thx = usSession(new Date("2026-11-26T17:00:00Z"));
assert.equal(thx.state, "holiday");
assert.equal(thx.label, "휴장(추수감사절)");
// 조기 폐장일(11/27) 현지 14:00(ET=19:00Z)은 이미 마감 후, 12:00(17:00Z)은 정규장
assert.equal(usSession(new Date("2026-11-27T17:00:00Z")).state, "regular");
assert.equal(usSession(new Date("2026-11-27T19:00:00Z")).state, "after_close");
// 일반 거래일 14:00(ET)은 정규장
assert.equal(usSession(new Date("2026-11-30T19:00:00Z")).state, "regular");
console.log("calendar/session ok");

// ── 푸시 알림 규칙 ───────────────────────────────────────────────────────────
import { cardNotices, filterNew, releaseNotices, DEFAULT_PREFS } from "../src/lib/push/rules.ts";
import type { CardLike, EventLike } from "../src/lib/push/rules.ts";

const days = { kr: "2026-12-01", us: "2026-11-30" };
const baseCard: CardLike = {
  symbol: "005930.KS", name: "삼성전자", currency: "KRW", price: 80000, changePct: 0.5, live: true, stale: false,
  held: null, watch: null, plan: { action: "watch" },
};
assert.equal(cardNotices([baseCard], days, DEFAULT_PREFS).length, 0);
const hit: CardLike = { ...baseCard, watch: { targetBuy: 81000, targetSell: null, hit: "buy" } };
const hitN = cardNotices([hit], days, DEFAULT_PREFS);
assert.equal(hitN.length, 1);
assert.equal(hitN[0].category, "target");
// 장이 닫혔거나(휴장 포함) 시세가 오래되면 아무것도 보내지 않는다
assert.equal(cardNotices([{ ...hit, live: false }], days, DEFAULT_PREFS).length, 0);
assert.equal(cardNotices([{ ...hit, stale: true }], days, DEFAULT_PREFS).length, 0);
// 설정으로 끄면 보내지 않는다
assert.equal(cardNotices([hit], days, { ...DEFAULT_PREFS, target: false }).length, 0);
// 손절: 평균단가 -8% 이하
const stopN = cardNotices([{ ...baseCard, held: { pnlPct: -9 } }], days, DEFAULT_PREFS);
assert.ok(stopN.some((n) => n.category === "stop"));
assert.equal(cardNotices([{ ...baseCard, held: { pnlPct: -3 } }], days, DEFAULT_PREFS).some((n) => n.category === "stop"), false);
// 급등락 단계: 같은 날 키가 안정적이어야 중복 발송이 막힌다
const move1 = cardNotices([{ ...baseCard, held: { pnlPct: 1 }, changePct: 5.4 }], days, DEFAULT_PREFS);
const move2 = cardNotices([{ ...baseCard, held: { pnlPct: 1 }, changePct: 5.9 }], days, DEFAULT_PREFS);
assert.ok(move1.length >= 1);
assert.deepEqual(move1.map((n) => n.key), move2.map((n) => n.key));
const sent = Object.fromEntries(move1.map((n) => [n.key, Date.now()]));
assert.equal(filterNew(move2, sent).length, 0);
assert.equal(filterNew(move2, {}).length, move2.length);

const ev = (releaseMs: number, status = "upcoming", name = "미국 고용보고서"): EventLike => ({ id: "x", name, releaseMs, status, releaseEt: "2026-12-04T08:30:00-05:00", metrics: [] });
const T0 = Date.parse("2026-12-04T13:00:00Z"); // 22:00 KST
const noHoliday = () => false;
assert.equal(releaseNotices([ev(T0 + 25 * 60_000)], T0, DEFAULT_PREFS, noHoliday).length, 1);
assert.equal(releaseNotices([ev(T0 + 45 * 60_000)], T0, DEFAULT_PREFS, noHoliday).length, 0, "30분보다 먼저 보내지 않는다");
assert.equal(releaseNotices([ev(T0 - 60_000)], T0, DEFAULT_PREFS, noHoliday).length, 0, "이미 지난 발표");
assert.equal(releaseNotices([ev(T0 + 25 * 60_000, "released")], T0, DEFAULT_PREFS, noHoliday).length, 0);
assert.equal(releaseNotices([ev(T0 + 25 * 60_000)], T0, DEFAULT_PREFS, () => true).length, 0, "미국 휴장일");
assert.equal(releaseNotices([ev(T0 + 25 * 60_000)], T0, { ...DEFAULT_PREFS, release: false }, noHoliday).length, 0);
// 새벽 발표(04:00 KST = 19:00Z 전날)는 night=false 일 때 숨긴다
const dawn = Date.parse("2026-12-10T19:00:00Z"); // 12/11 04:00 KST
assert.equal(releaseNotices([ev(dawn, "upcoming", "FOMC")], dawn - 20 * 60_000, DEFAULT_PREFS, noHoliday).length, 1);
assert.equal(releaseNotices([ev(dawn, "upcoming", "FOMC")], dawn - 20 * 60_000, { ...DEFAULT_PREFS, night: false }, noHoliday).length, 0);
console.log("push rules ok");

// ── 신호 채점 ────────────────────────────────────────────────────────────────
import { hitRuleText, scoreOne, shouldLog, summarize } from "../src/lib/signals/score.ts";
import type { SignalRecord } from "../src/lib/signals/score.ts";

const bars = [
  { day: "2026-11-23", c: 100 }, { day: "2026-11-24", c: 102 }, { day: "2026-11-25", c: 101 },
  { day: "2026-11-26", c: 104 }, { day: "2026-11-27", c: 103 }, { day: "2026-11-30", c: 99 },
];
const rec = (act: SignalRecord["act"], day = "2026-11-23", price = 100): SignalRecord => ({
  t: `${day}T01:00:00Z`, sym: "AAA", name: "에이", mkt: "KR", day, act, label: act, price, cur: "KRW", held: false, score: 0, atrPct: 2, entry: null, target: null, stop: null,
});
const today = "2026-12-01";
assert.equal(scoreOne(rec("buy"), bars, 1, today)?.hit, true); // 102 > 100
assert.equal(scoreOne(rec("sell"), bars, 1, today)?.hit, false);
assert.equal(scoreOne(rec("stop"), bars, 5, today)?.hit, true); // 5거래일 뒤 99 < 100
assert.equal(scoreOne(rec("buy"), bars, 20, today), null, "미래 막대는 채점하지 않는다");
// 아직 마감되지 않은 오늘 막대로는 채점하지 않는다
assert.equal(scoreOne(rec("buy", "2026-11-30", 99), bars, 1, "2026-11-30"), null);
assert.equal(scoreOne(rec("watch", "2026-11-23", 101), bars, 1, today)?.hit, true); // |+0.99%| ≤ 2×√1
assert.equal(hitRuleText("buy", 2, 1), "기준가보다 오르면 적중");
assert.equal(hitRuleText("watch", 2, 1), "±2.0% 이내면 적중");
assert.equal(hitRuleText("watch", 2, 5), "±4.5% 이내면 적중");
const acc = summarize([rec("buy"), rec("sell")], () => bars, () => today);
assert.equal(acc.total, 2);
assert.equal(acc.cells.buy[1].n, 1);
assert.equal(acc.cells.buy[1].rate, 100);
assert.equal(acc.cells.sell[1].rate, 0);
assert.equal(shouldLog(undefined, "buy", "2026-12-01"), true);
assert.equal(shouldLog({ act: "buy", day: "2026-12-01" }, "buy", "2026-12-01"), false);
assert.equal(shouldLog({ act: "buy", day: "2026-12-01" }, "sell", "2026-12-01"), true);
assert.equal(shouldLog({ act: "buy", day: "2026-11-30" }, "buy", "2026-12-01"), true);
console.log("signal scoring ok");

// ── 2026-12-01 회귀: 한국 종목 전일 종가는 KRX 일봉 직전 봉(통합 시세 pcv 아님) ─────────
import { priorBarClose } from "../src/lib/market/naver.ts";
const dayBar = (ymd: string, c: number) => ({ t: Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) / 1000, o: null, h: c, l: c, c, v: null });
const samsungBars = [dayBar("2026-11-27", 179500), dayBar("2026-11-30", 191100), dayBar("2026-12-01", 194800)];
assert.equal(priorBarClose(samsungBars, "2026-12-01"), 191100, "pcv 191,700 이 아니라 11/30 일봉 종가");
assert.ok(Math.abs((194800 / 191100 - 1) * 100 - 1.94) < 0.005);
const hynixBars = [dayBar("2026-11-30", 1249000), dayBar("2026-12-01", 1286000)];
assert.ok(Math.abs((1286000 / (priorBarClose(hynixBars, "2026-12-01") as number) - 1) * 100 - 2.96) < 0.005);
// 오늘 봉이 아직 없을 때(장 시작 직후)도 직전 거래일 봉
assert.equal(priorBarClose(samsungBars.slice(0, 2), "2026-12-01"), 191100);
assert.equal(priorBarClose(samsungBars.slice(0, 1), "2026-11-27"), null);
assert.equal(priorBarClose(samsungBars, null), null);
// 급등락 알림은 같은 changePct 를 쓴다: 3% 구간 아래면 단계 알림이 없어야 한다(잘못된 3.96% 가 아님)
const fixedCard: CardLike = { ...baseCard, symbol: "000660.KS", name: "SK하이닉스", price: 1286000, changePct: (1286000 / 1249000 - 1) * 100, held: { pnlPct: 1 } };
assert.equal(cardNotices([fixedCard], days, DEFAULT_PREFS).filter((n) => n.category === "move").length, 0, "+2.96% 는 3% 단계 미만");
assert.equal(cardNotices([{ ...fixedCard, changePct: (1286000 / 1237000 - 1) * 100 }], days, DEFAULT_PREFS).filter((n) => n.category === "move").length, 1, "잘못된 기준(+3.96%)이면 알림이 나갔을 것");
console.log("prev-close regression ok");

// ── 미래 핵심 요약의 '가장 가까운 이벤트'는 카운트다운 보드(macro)와 같아야 한다 ─────────
import { nearestEventLines } from "../src/lib/macro/summary.ts";
const NFP = { type: "EMP", name: "미국 고용보고서", kstText: "12/4(금) 22:30" };
const JOLTS = { type: "JOLTS", name: "미국 구인·이직(JOLTS)", kstText: "12/2(수) 00:00" };
const studyEmp = { n: 130, upRatio: 55, mean: -0.03 };
const studyOf = (t: string) => (t === "EMP" ? studyEmp : null);
const lines = nearestEventLines(JOLTS, NFP, studyOf);
assert.match(lines[0], /JOLTS/);
assert.match(lines[0], /12\/2\(수\) 00:00/);
assert.doesNotMatch(lines[0], /고용보고서/, "보드의 JOLTS 와 첫 줄이 어긋나면 안 된다");
assert.match(lines[1], /통계가 있는/);
assert.match(lines[1], /고용보고서/);
assert.match(lines[1], /55%/);
// 가장 가까운 발표가 통계 대상이면 한 줄(같은 이벤트가 두 번 나오지 않음)
assert.equal(nearestEventLines(NFP, NFP, studyOf).length, 1);
assert.match(nearestEventLines(NFP, NFP, studyOf)[0], /55%/);
// macro 가 없으면 future.json 의 것으로 대신
assert.match(nearestEventLines(null, NFP, studyOf)[0], /고용보고서/);
assert.deepEqual(nearestEventLines(null, null, studyOf), []);
console.log("future summary ok");

// ── 미국 10년물 5% 돌파·이탈 알림 ─────────
import { rateNotice } from "../src/lib/push/rules.ts";
{
  const P = DEFAULT_PREFS;
  // 처음 보는 값은 상태만 기록(알림 없음) — 이미 5% 위인 채 켜도 알림이 쏟아지지 않는다
  assert.deepEqual(rateNotice(5.054, "2026-12-01", null, P), { notice: null, next: "above" });
  assert.deepEqual(rateNotice(4.9, "2026-12-01", null, P), { notice: null, next: "below" });
  // 아래 → 위: 돌파
  const up = rateNotice(5.054, "2026-12-01", "below", P);
  assert.equal(up.next, "above");
  assert.equal(up.notice?.category, "rates");
  assert.match(up.notice?.title ?? "", /5% 돌파/);
  assert.match(up.notice?.body ?? "", /5\.054%/);
  assert.equal(up.notice?.key, "rates:us10y:up:2026-12-01");
  // 위 → 아래: 이탈은 4.98 미만이어야 한다(5.00~4.98 사이는 이전 상태 유지 → 깜빡임 방지)
  assert.equal(rateNotice(4.99, "2026-12-02", "above", P).notice, null);
  assert.equal(rateNotice(4.99, "2026-12-02", "above", P).next, "above");
  const down = rateNotice(4.97, "2026-12-02", "above", P);
  assert.equal(down.next, "below");
  assert.match(down.notice?.title ?? "", /아래로/);
  // 같은 상태면 알림 없음, 값이 없으면 이전 상태 유지, 설정이 꺼져 있으면 알림만 없고 상태는 갱신
  assert.equal(rateNotice(5.1, "2026-12-02", "above", P).notice, null);
  assert.deepEqual(rateNotice(null, "x", "above", P), { notice: null, next: "above" });
  const off = rateNotice(5.05, "2026-12-01", "below", { ...P, rates: false });
  assert.equal(off.notice, null);
  assert.equal(off.next, "above");
  // 이미 보낸 알림은 filterNew 가 거른다
  assert.equal(filterNew([up.notice!], { [up.notice!.key]: 1 }).length, 0);
  assert.equal(DEFAULT_PREFS.rates, true);
}
console.log("rate notice ok");

// v11: 원/달러는 서울 하나은행 고시 일별 계열(네이버) — 쉼표 가격 파싱, 오름차순, 직전 행 기준 등락 부호
{
  const { parseFxRows } = await import("../src/lib/market/naver.ts");
  const rows = parseFxRows([
    { localTradedAt: "2026-12-02", closePrice: "1,325.20" },
    { localTradedAt: "2026-12-01", closePrice: "1,329.00" },
    { localTradedAt: "2026-11-30", closePrice: "1,327.00" },
    { localTradedAt: "bad", closePrice: "1" },
    { localTradedAt: "2026-11-29", closePrice: "x" },
  ]);
  assert.deepEqual(rows.map((r) => r.day), ["2026-11-30", "2026-12-01", "2026-12-02"]);
  assert.equal(rows[2].close, 1325.2);
  // 12/2 전일 대비: 야후 UTC 기준이면 +, 서울 고시 직전 행(1,329.00) 기준이면 −
  assert.ok(rows[2].close - rows[1].close < 0);
  assert.equal(Math.round(((rows[2].close / rows[1].close - 1) * 100) * 100) / 100, -0.29);
  assert.deepEqual(parseFxRows("nope"), []);
}
console.log("fx rows ok");

// v12: 원/달러 오늘 값은 하나은행 현재 고시(소수점 그대로). 원 단위 반올림 후 계산(−0.38%) 금지
{
  const { parseFxLive, mergeFxLive, parseFxRows } = await import("../src/lib/market/naver.ts");
  const live = parseFxLive({ exchangeInfo: { localTradedAt: "2026-12-02T14:26:00+09:00", closePrice: "1,324.60", fluctuations: "-4.40", fluctuationsRatio: "-0.33", degreeCount: 301 } });
  assert.ok(live);
  assert.equal(live.price, 1324.6);
  assert.equal(live.prevClose, 1329);
  assert.equal(live.ratio, -0.33);
  assert.equal(live.day, "2026-12-02");
  assert.equal(parseFxLive({ exchangeInfo: { closePrice: "x" } }), null);
  assert.equal(parseFxLive("nope"), null);
  const list = parseFxRows([
    { localTradedAt: "2026-11-30", closePrice: "1,327.00" },
    { localTradedAt: "2026-12-01", closePrice: "1,329.00" },
    { localTradedAt: "2026-12-02", closePrice: "1,324.00" }, // 목록은 늦게 갱신돼 반올림된 값처럼 보일 수 있다
  ]);
  const m = mergeFxLive(list, live);
  assert.equal(m.price, 1324.6);
  assert.equal(m.prevClose, 1329);
  const pct = ((m.price - m.prevClose) / m.prevClose) * 100;
  assert.equal(pct.toFixed(2), "-0.33");
  // 원 단위로 반올림(1,325)하거나 낡은 목록 값(1,324.00)으로 계산하면 −0.30%, −0.38% 로 어긋난다 — 쓰지 않는다
  assert.equal((((Math.round(m.price) - m.prevClose) / m.prevClose) * 100).toFixed(2), "-0.30");
  assert.equal((((1324 - m.prevClose) / m.prevClose) * 100).toFixed(2), "-0.38");
  // 자정 직후: 목록의 직전 행(1,325.90)과 무관하게 고시의 등락(−2.90, −0.22%)을 그대로 쓴다
  const after = parseFxLive({ exchangeInfo: { localTradedAt: "2026-12-03T00:06:42+09:00", closePrice: "1,326.10", fluctuations: "-2.90", fluctuationsRatio: "-0.22" } });
  const m2 = mergeFxLive(parseFxRows([{ localTradedAt: "2026-12-01", closePrice: "1,329.00" }, { localTradedAt: "2026-12-02", closePrice: "1,326.10" }]), after);
  assert.equal(m2.price, 1326.1);
  assert.equal(m2.prevClose, 1329);
  assert.equal((((m2.price - m2.prevClose) / m2.prevClose) * 100).toFixed(2), "-0.22");
  // 현재 고시를 못 받으면 목록 그대로(반올림 없이)
  const fallback = mergeFxLive(list, null);
  assert.equal(fallback.price, 1324);
  assert.equal(fallback.prevClose, 1329);
}
console.log("fx live ok");

// v13: 하나은행 고시는 영업일 단위(자정 뒤에도 같은 영업일의 고시회차가 이어짐). 목록과 현재 고시를 섞어 값이 어긋나면 안 된다
{
  const { parseFxLive, mergeFxLive, parseFxRows } = await import("../src/lib/market/naver.ts");
  const { fxAction } = await import("../src/lib/fx-check.ts");
  const row = (d: string, c: string) => ({ localTradedAt: d, closePrice: c });
  const live = (at: string, price: string, change: string, ratio: string) => parseFxLive({ exchangeInfo: { localTradedAt: at, closePrice: price, fluctuations: change, fluctuationsRatio: ratio, degreeCount: 680 } });
  // QA v12: 12/3 00:15 고시 1,326.70 / −2.30 / −0.17%, 목록의 12/2 행은 1,326.40 으로 늦음 → 행을 둘로 가르지 않고 12/2 행을 현재 고시로 맞춘다
  const rows = parseFxRows([row("2026-11-30", "1,327.00"), row("2026-12-01", "1,329.00"), row("2026-12-02", "1,326.40")]);
  const m = mergeFxLive(rows, live("2026-12-03T00:15:30+09:00", "1,326.70", "-2.30", "-0.17"));
  assert.equal(m.rows.length, 3);
  assert.equal(m.day, "2026-12-02");
  assert.equal(m.price, 1326.7);
  assert.equal(m.change, -2.3);
  assert.equal(m.prevClose, 1329);
  assert.equal(m.ratio, -0.17);
  assert.equal(m.rows[2].close, 1326.7);
  assert.equal(m.matched, true);
  assert.equal(m.prevClose, Math.round((m.price - m.change) * 100) / 100); // 전일 = 현재값 − 등락
  // 새 영업일이 시작되면(직전 영업일 행이 확정) 한 행 붙인다
  const next = mergeFxLive(rows, live("2026-12-03T09:01:00+09:00", "1,327.40", "1.00", "0.08"));
  assert.equal(next.rows.length, 4);
  assert.equal(next.day, "2026-12-03");
  assert.equal(next.prevClose, 1326.4);
  assert.equal(next.change, 1);
  // 목록이 아직 못 따라온 경우(전일이 어느 행과도 안 맞음): 마지막 행을 고시로 바꾸되 등락은 고시 그대로
  const lag = mergeFxLive(rows, live("2026-12-03T00:15:30+09:00", "1,326.70", "-9.00", "-0.68"));
  assert.equal(lag.matched, false);
  assert.equal(lag.rows.length, 3);
  assert.equal(lag.change, -9);
  assert.equal(lag.prevClose, 1335.7);
  // 현재 고시가 없으면 목록의 두 마지막 행(같은 계열)으로 계산
  const none = mergeFxLive(rows, null);
  assert.equal(none.live, false);
  assert.equal(none.prevClose, 1329);
  assert.equal(Math.round(none.change * 100) / 100, -2.6);
  // 재확인 규칙
  assert.equal(fxAction({ state: "pending" }), "wait");
  assert.equal(fxAction({ state: "mismatch" }), "regenerate");
  assert.equal(fxAction({ state: "ok" }), "done");
  assert.equal(fxAction({ state: "none" }), "done");
  assert.equal(fxAction(undefined), "wait");
}
console.log("fx v13 ok");

// ── v15: 원/엔 급변 알림 · 설정 정리 · '이후 최저' 문구 ──
import { jpyNotice, sanitizePrefs, JPY_PCT_CHOICES, DEFAULT_JPY_PCT } from "../src/lib/push/rules.ts";
import { lowChip, lowText } from "../src/lib/insights/format.ts";
{
  // 기본값: 켜짐, 1.0%
  assert.equal(DEFAULT_PREFS.jpy, true);
  assert.equal(DEFAULT_PREFS.jpyPct, DEFAULT_JPY_PCT);
  assert.equal(DEFAULT_JPY_PCT, 1.0);
  assert.deepEqual([...JPY_PCT_CHOICES], [0.5, 0.7, 1.0, 1.5, 2.0]);
  // 알 수 없는 키·잘못된 타입·목록 밖 임계는 버린다
  const p = sanitizePrefs({ jpy: false, jpyPct: 0.7, evil: true, rates: "yes", night: false });
  assert.equal(p.jpy, false);
  assert.equal(p.jpyPct, 0.7);
  assert.equal(p.rates, true);
  assert.equal(p.night, false);
  assert.equal("evil" in p, false);
  assert.equal(sanitizePrefs({ jpyPct: 3 }).jpyPct, 1.0);
  assert.equal(sanitizePrefs({ jpyPct: "1.5" }).jpyPct, 1.0);
  assert.equal(sanitizePrefs({ jpyPct: 1.5 }, { ...DEFAULT_PREFS, jpyPct: 0.5 }).jpyPct, 1.5);
  assert.equal(sanitizePrefs({}, { ...DEFAULT_PREFS, jpyPct: 0.5 }).jpyPct, 0.5);
  assert.equal(sanitizePrefs(null).jpy, true);

  const noonKst = Date.parse("2026-12-03T03:00:00Z"); // 12:00 KST
  const nightKst = Date.parse("2026-12-03T17:30:00Z"); // 02:30 KST
  const leg = { asOf: "2026-12-03", value: 815.2, prev: 825.25, d1: -1.22, final: false, noticeAt: "11:02" };
  const n = jpyNotice(leg, DEFAULT_PREFS, noonKst);
  assert.ok(n);
  assert.equal(n.key, "jpy:2026-12-03:dn");
  assert.equal(n.category, "jpy");
  assert.match(n.title, /원\/엔 급락 ▼1\.22%/);
  assert.match(n.body, /100엔당 815\.20원 · 전 영업일 825\.25원 · 하나은행 고시 11:02\(잠정\) · 기준 ±1%/);
  // 임계 미만이면 없음 · 임계를 낮추면 생김
  assert.equal(jpyNotice({ ...leg, d1: -0.4 }, DEFAULT_PREFS, noonKst), null);
  assert.ok(jpyNotice({ ...leg, d1: -0.55 }, { ...DEFAULT_PREFS, jpyPct: 0.5 }, noonKst));
  // 경계값(정확히 임계)은 알림
  assert.ok(jpyNotice({ ...leg, d1: 1.0 }, DEFAULT_PREFS, noonKst));
  assert.equal(jpyNotice({ ...leg, d1: 1.0 }, DEFAULT_PREFS, noonKst)?.key, "jpy:2026-12-03:up");
  // 꺼져 있으면 없음 · 값 없음
  assert.equal(jpyNotice(leg, { ...DEFAULT_PREFS, jpy: false }, noonKst), null);
  assert.equal(jpyNotice(null, DEFAULT_PREFS, noonKst), null);
  assert.equal(jpyNotice({ ...leg, d1: null }, DEFAULT_PREFS, noonKst), null);
  // 새벽: night 꺼지면 없음, 켜지면 있음
  assert.equal(jpyNotice(leg, { ...DEFAULT_PREFS, night: false }, nightKst), null);
  assert.ok(jpyNotice(leg, DEFAULT_PREFS, nightKst));
  // 같은 영업일·방향은 한 번만
  assert.equal(filterNew([n], { [n.key]: Date.now() }).length, 0);

  // '역대 최저'라는 말은 만들지 않는다
  const since = { lowestInData: false, since: "2007-12-27", sinceClose: 823.41, years: 18.9, dataFrom: "2004-04-12" };
  assert.equal(lowText(since), "2007.12.27 이후 최저(약 19년 만)");
  assert.equal(lowChip(since), "2007년 12월 이후 최저");
  assert.equal(lowText({ lowestInData: true, years: 22.6, dataFrom: "2004-04-12" }), "자료 시작(2004.04) 이후 최저");
  assert.equal(lowText(null), null);
  for (const t of [lowText(since), lowChip(since), lowText({ lowestInData: true, years: 1, dataFrom: "2004-04-12" })]) assert.ok(!String(t).includes("역대"));
}
console.log("v15 jpy ok");

// ── v16: 삼각 환율 실시간 계산 · 원/달러 공용 값 · 최근 저점 기준일 ──
import { changePct5, computeFxCross, hanaLeg, lowSince, parseWorldRows, worldLeg } from "../src/lib/market/fx-cross.ts";
import { currentUsdKrw, overlayUsdKrw, publishUsdKrw, resetUsdKrwForTest } from "../src/lib/fx-store.ts";
{
  const rows = (pairs: [string, number][]) => pairs.map(([day, close]) => ({ day, close }));
  const usd = rows([["2026-11-30", 1327.0], ["2026-12-01", 1329.0], ["2026-12-02", 1327.5], ["2026-12-03", 1321.0], ["2026-12-04", 1321.5]]);
  const jpy = rows([["2026-11-26", 843.88], ["2026-11-27", 838.53], ["2026-11-30", 831.35], ["2026-12-01", 826.26], ["2026-12-02", 825.25], ["2026-12-03", 821.49], ["2026-12-04", 822.31]]);
  const mk = (price: number, prevClose: number, at: string, day: string, round: number) => ({ price, change: Math.round((price - prevClose) * 1e4) / 1e4, ratio: Math.round((price / prevClose - 1) * 1e4) / 1e2, prevClose, day, at: new Date(at).toISOString(), round });
  const seed = rows([["2004-04-12", 1074.13], ["2007-11-14", 820.75], ["2007-12-26", 822.6], ["2007-12-27", 823.41], ["2015-01-02", 900.0]]);
  const world = parseWorldRows([
    { localTradedAt: "2026-12-04T00:00:00+09:00", closePrice: "160.7000", openPrice: "160.9", highPrice: "161.0", lowPrice: "160.5" },
    { localTradedAt: "2026-12-03T00:00:00+09:00", closePrice: "160.8200", openPrice: "160.8", highPrice: "161.2", lowPrice: "160.6" },
    { localTradedAt: "2026-12-02T00:00:00+09:00", closePrice: "160.8500", openPrice: "160.84", highPrice: "161.47", lowPrice: "160.47" },
    { localTradedAt: "2026-12-01T00:00:00+09:00", closePrice: "160.8500" },
    { localTradedAt: "2026-11-30T00:00:00+09:00", closePrice: "159.6000" },
    { localTradedAt: "2026-11-27T00:00:00+09:00", closePrice: "159.5500" },
  ]);
  // 일요일 16:04: 현재 고시는 금요일(12/4) 영업일의 회차 → 새 행을 붙이지 않고 12/4 행을 현재 고시로 바꾼다
  const liveU = mk(1321.5, 1321.0, "2026-12-06T16:04:43+09:00", "2026-12-06", 892);
  const liveJ = mk(822.31, 821.49, "2026-12-06T16:04:43+09:00", "2026-12-06", 892);
  const out = computeFxCross({ usdkrw: { rows: usd, live: liveU }, jpykrw: { rows: jpy, live: liveJ }, usdjpy: world }, seed, "2026-12-06");
  assert.equal(out.usdkrw?.asOf, "2026-12-04");
  assert.equal(out.usdkrw?.value, 1321.5);
  assert.equal(out.usdkrw?.final, false);
  assert.equal(out.usdkrw?.noticeAt, "16:04");
  assert.equal(out.usdkrw?.d5, null); // 봉 5개뿐이라 5일 변화는 계산하지 않는다
  assert.equal(out.jpykrw?.asOf, "2026-12-04");
  assert.equal(out.jpykrw?.d1, 0.1);
  assert.equal(out.usdjpy?.asOf, "2026-12-04");
  assert.equal(out.usdjpy?.value, 160.7);
  assert.equal(out.usdjpy?.high, 161.0);
  assert.deepEqual(out.missing, []);
  // 현재 822.31 은 12/3(821.49)보다 높아 1년 안에 더 낮은 날이 있다 → low 없음, 최근 저점(12/3)으로 기준일 재계산
  assert.equal(out.jpykrw?.low, null);
  assert.equal(out.jpykrw?.recentLow?.asOf, "2026-12-03");
  assert.equal(out.jpykrw?.recentLow?.value, 821.49);
  assert.equal(out.jpykrw?.recentLow?.low?.since, "2007-11-14");
  assert.equal(Math.round(out.jpykrw?.recentLow?.low?.years ?? 0), 19);
  // 같은 회차(892) → 재정 달러/엔 계산, 다른 회차면 없음
  assert.equal(out.implied?.usdjpy, Math.round((1321.5 / 8.2231) * 100) / 100);
  assert.equal(out.implied?.gapVsMarket, 0.01); // 같은 날짜(12/4)의 시장 종가 160.70 과 비교
  const out2 = computeFxCross({ usdkrw: { rows: usd, live: liveU }, jpykrw: { rows: jpy, live: { ...liveJ, round: 893 } }, usdjpy: world }, seed, "2026-12-06");
  assert.equal(out2.implied, null);
  // 달러/엔 오늘 행은 확정으로 쓰지 않는다
  assert.equal(worldLeg(world, "2026-12-04")?.asOf, "2026-12-03");
  // 하루 전 값: 원/엔 12/3 확정 직후(12/4 행 없음)에는 12/3 이 마지막 행, 현재 고시가 있으면 잠정
  const hl = hanaLeg(jpy.slice(0, 6), mk(822.77, 825.25, "2026-12-04T00:20:53+09:00", "2026-12-04", 749), "2026-12-04");
  assert.equal(hl.leg?.asOf, "2026-12-03");
  assert.equal(hl.leg?.value, 822.77);
  assert.equal(hl.leg?.d1, -0.3);
  assert.equal(hl.leg?.final, false);
  assert.equal(hl.bars.length, 6);
  // 현재 고시가 없으면: 마지막 행이 오늘 이전이면 확정
  assert.equal(hanaLeg(jpy, null, "2026-12-07").leg?.final, true);
  assert.equal(hanaLeg(jpy, null, "2026-12-04").leg?.final, false);
  // '이후 최저' 기준일은 값이 바뀔 때마다 다시 계산(캐시 없음)
  const hist = rows([["2007-12-26", 822.6], ["2007-12-27", 823.41], ["2015-01-02", 900.0], ["2026-12-01", 826.26]]);
  assert.equal(lowSince(hist, "2026-12-02", 825.25)?.since, "2007-12-27");
  assert.equal(lowSince(hist, "2026-12-03", 822.77)?.since, "2007-12-26");
  assert.equal(lowSince(hist, "2026-12-03", 800)?.lowestInData, true);
  assert.equal(lowSince([...hist, { day: "2026-06-01", close: 800 }], "2026-12-03", 822.77), null);

  // 원/달러 공용 저장소: 고시 시각이 가장 늦은 값 하나만 남는다
  resetUsdKrwForTest();
  publishUsdKrw({ price: 1321.5, change: 0.5, pct: 0.04, d5: 0.2, at: "2026-12-06T16:04:43+09:00", src: "snapshot" });
  publishUsdKrw({ price: 1321.9, change: 0.9, pct: 0.07, d5: 0.33, at: "2026-12-06T16:20:00+09:00", src: "tile" });
  publishUsdKrw({ price: 1321.4, change: 0.4, pct: 0.03, d5: 0.1, at: "2026-12-06T16:10:00+09:00", src: "snapshot" }); // 더 오래된 값은 무시
  publishUsdKrw({ price: 1000, change: 0, pct: 0, d5: 0, at: null, src: "x" }); // 시각 없는 값은 무시
  publishUsdKrw({ price: Number.NaN, change: 0, pct: 0, d5: 0, at: "2026-12-06T16:30:00+09:00", src: "x" });
  assert.equal(currentUsdKrw()?.price, 1321.9);
  assert.equal(currentUsdKrw()?.d5, 0.33);
  assert.equal(currentUsdKrw()?.src, "tile");
  assert.equal(currentUsdKrw()?.at, new Date("2026-12-06T16:20:00+09:00").toISOString());
  // 같은 시각이면 나중에 받은 값. 5일도 그 관측의 값으로 같이 바뀐다.
  publishUsdKrw({ price: 1321.95, change: 0.95, pct: 0.07, d5: 0.41, at: "2026-12-06T16:20:00+09:00", src: "fx" });
  assert.equal(currentUsdKrw()?.price, 1321.95);
  assert.equal(currentUsdKrw()?.d5, 0.41);
  const base = { value: 1320, d1: 0.1, d5: 0.4, prev: 1318 };
  const fresh = overlayUsdKrw(base, currentUsdKrw(), "2026-12-06T16:10:00+09:00");
  assert.equal(fresh.value, 1321.95);
  assert.equal(fresh.d1, 0.07);
  assert.equal(fresh.d5, 0.41);
  const kept = overlayUsdKrw(base, currentUsdKrw(), "2026-12-06T16:30:00+09:00");
  assert.equal(kept.value, 1320);
  assert.equal(kept.d5, 0.4);
  assert.equal(changePct5([100, 101, 102, 103, 104]), null);
  assert.equal(changePct5([100, 101, 102, 103, 104, 110]), 10);
}
console.log("v16 fx ok");

// ── v16.1: 브리프 원/달러 잠정 라벨 ──
import { annotateFxProvisional, briefFxProvisional } from "../src/lib/fx-brief.ts";
{
  assert.equal(briefFxProvisional({ final: false }, "2026-12-04", []), true);
  assert.equal(briefFxProvisional({ final: true }, "2026-12-04", []), false);
  assert.equal(briefFxProvisional(undefined, "2026-12-04", []), false);
  assert.equal(briefFxProvisional(null, "2026-12-04", []), false);
  // 이후 날짜 브리프가 있으면 표시는 확정(12/2 의 stale final=false)
  assert.equal(briefFxProvisional({ final: false }, "2026-12-02", ["2026-12-03", "2026-12-04"]), false);
  assert.equal(briefFxProvisional({ final: false }, "2026-12-04", ["2026-12-03"]), true);

  const body = `미국(12/3 종가) **S&P 500** ▲0.06% · **원/달러 1,322.40원** (원화 약세) · **미 10년물 5.076%**
### 삼성전자

- 종가 **190,900원** · 12/3 대비 ▼9,100원 (-4.55%)
### SK하이닉스

- 종가 **1,268,000원** · 12/3 대비 ▼64,000원 (-4.80%)
### 원/달러 환율

- 종가 **1,322.40원** · 12/3 대비 ▲1.40원 (+0.11%)
- 이날은 **원화 약세**입니다.
   - 근거: 원/달러 +0.11% · 기준 한국 12/4 고시
   - 근거: 10년물 5.076% · 기준 미국 12/3 종가`;
  const tagged = annotateFxProvisional(body);
  assert.match(tagged, /\*\*원\/달러 1,322\.40원 · 잠정\*\*/);
  assert.match(tagged, /### 원\/달러 환율 · 잠정/);
  assert.match(tagged, /- 잠정 \*\*1,322\.40원\*\* · 12\/3 대비/);
  assert.match(tagged, /근거: 원\/달러 \+0\.11% · 기준 한국 12\/4 고시 · 잠정/);
  assert.ok(!tagged.includes("10년물 5.076% · 기준 미국 12/3 종가 · 잠정"));
  assert.match(tagged, /### 삼성전자\n\n- 종가 \*\*190,900원\*\*/);
  assert.match(tagged, /### SK하이닉스\n\n- 종가 \*\*1,268,000원\*\*/);
  assert.ok(!tagged.includes("- 잠정 **190,900원**"));
  assert.ok(!tagged.includes("- 잠정 **1,268,000원**"));
  // 이미 있으면 다시 붙이지 않는다
  const again = annotateFxProvisional(tagged);
  assert.equal((again.match(/잠정/g) || []).length, (tagged.match(/잠정/g) || []).length);
}
console.log("v16.1 fx-brief ok");

// ── v17: 홈 분위기 · 츄르 한마디 ──
import { firstInsightSentence, moodFromKospi, sparkCloses, splitBrief, splitSummaryUsFx, KOSPI_MOOD_THRESHOLD } from "../src/lib/home-brief.ts";
{
  assert.equal(KOSPI_MOOD_THRESHOLD, 0.5);
  assert.equal(moodFromKospi(0.5), "clear");
  assert.equal(moodFromKospi(4.34), "clear");
  assert.equal(moodFromKospi(0.49), "cloud");
  assert.equal(moodFromKospi(0), "cloud");
  assert.equal(moodFromKospi(-0.49), "cloud");
  assert.equal(moodFromKospi(-0.5), "rain");
  assert.equal(moodFromKospi(Number.NaN), "cloud");
  const body = `## 핵심 요약\n\n- 코스피\n\n## 그래서 무엇이 중요한가\n\n1. **[위험 선호] 코스피가 하루 만에 4.34% 올랐습니다.** — 종가 4,915.68은 전 거래일 대비 상승입니다.\n   - 근거: 코스피 +4.34% · 기준 2026.11.27 종가\n\n인사이트는 규칙으로 계산한 해석입니다.\n`;
  assert.equal(firstInsightSentence(body), "코스피가 하루 만에 4.34% 올랐습니다.");
  const { blocks } = splitBrief(`${body}\n---\n면책 문장입니다.\n`, false);
  assert.ok(blocks.some((b) => b.id === "insight" && b.collapsible));
  assert.ok(blocks.some((b) => b.id === "summary" && !b.collapsible));
  assert.equal(firstInsightSentence("## 핵심 요약\n\n없음"), null);
  assert.equal(firstInsightSentence("## 그래서 무엇이 중요한가\n\n"), null);
  assert.deepEqual(sparkCloses([{ date: "a", close: 1 }, { date: "b", close: 2 }, { date: "c", close: 3 }], 2), [2, 3]);
  assert.deepEqual(sparkCloses(undefined), []);
  const summaryLine =
    "- 미국 **S&P 500** ▲1.60%, **나스닥** ▲2.31%, **SOX** ▲4.69% · **원/달러 1,343.53원** (원화 약세) · **미 10년물 4.936%** ▲8.8bp";
  assert.equal(
    splitSummaryUsFx(summaryLine),
    "- 미국 **S&P 500** ▲1.60% · **나스닥** ▲2.31% · **SOX** ▲4.69%\n- 환율·금리 **원/달러 1,343.53원** (원화 약세) · **미 10년물 4.936%** ▲8.8bp",
  );
  const splitHome = splitBrief(`## 핵심 요약\n\n${summaryLine}\n`, false);
  const summaryHtml = splitHome.blocks.find((b) => b.id === "summary")?.html ?? "";
  assert.ok(summaryHtml.includes("환율·금리"));
  assert.ok(!summaryHtml.includes("▲1.60%,"));
}
console.log("v17 home ok");

// ── v19: 미국장 주도섹터 ──
import { countSectors, divergingBars, fmtKrwBig, fmtUsd, fmtUsdBig, fmtUsPct, isEtfOrLeverage, kstStamp, legendText, sectorColor, splitColumns, usSessionForKstRun, FALLBACK_SECTOR, SECTOR_COLORS } from "../src/lib/us-sectors/format.ts";
{
  // 원화 억·조
  assert.equal(fmtKrwBig(1_226e8), "1,226억");
  assert.equal(fmtKrwBig(2.7e12), "2.7조");
  assert.equal(fmtKrwBig(57.94e12), "57.9조");
  assert.equal(fmtKrwBig(9_999.6e8), "1.0조");
  assert.equal(fmtKrwBig(0.3e8), "1억");
  assert.equal(fmtKrwBig(null), "-");
  assert.equal(fmtUsPct(7), "+7.0%");
  assert.equal(fmtUsPct(-5.64), "-5.6%");
  assert.equal(fmtUsPct(0.01), "0.0%");
  assert.equal(fmtUsPct(2.345, 2), "+2.35%");
  assert.equal(fmtUsd(93.84), "$93.84");
  assert.equal(fmtUsd(326.5), "$326.50");
  assert.equal(fmtUsd(4), "$4.00");
  assert.equal(fmtUsd(85.2), "$85.20");
  assert.equal(fmtUsd(0.5123), "$0.5123");
  assert.equal(fmtUsdBig(12.3e9), "$12.3B");
  assert.equal(fmtUsdBig(50e6), "$50.0M");
  assert.equal(isEtfOrLeverage({ isEtf: true, symbol: "SOXS", name: "반도체 숏3배" }), true);
  assert.equal(isEtfOrLeverage({ isEtf: false, symbol: "AAPL", name: "애플" }), false);
  assert.equal(isEtfOrLeverage({ isEtf: false, symbol: "MSTX", name: "MSTR 2배" }), true);
  assert.equal(isEtfOrLeverage({ isEtf: false, symbol: "SOXS", name: "반도체 숏3배" }), true);
  assert.equal(isEtfOrLeverage({ symbol: "SOXS", name: "반도체 숏3배" }), true);
  assert.equal(isEtfOrLeverage({ symbol: "NVDA", name: "엔비디아" }), false);
  // 기준 시각(KST)
  assert.equal(kstStamp("2026-12-12T06:00:00+09:00"), "12/12 06:00");
  assert.equal(kstStamp("2026-07-10T20:00:00Z"), "07/11 05:00");
  // 누적바 합 = 항목 수, 범례 숫자와 같다
  const items = [
    ...Array.from({ length: 7 }, () => ({ sector: "반도체" })),
    ...Array.from({ length: 2 }, () => ({ sector: "소프트웨어" })),
    { sector: "바이오" },
    ...Array.from({ length: 10 }, (_, i) => ({ sector: i % 2 ? "지수" : FALLBACK_SECTOR })),
  ];
  const counts = countSectors(items);
  assert.equal(counts.reduce((a, c) => a + c.count, 0), 20);
  assert.deepEqual(counts.map((c) => c.sector), ["반도체", FALLBACK_SECTOR, "지수", "소프트웨어", "바이오"]);
  assert.equal(legendText(counts), "반도체 7 · 기타 5 · 지수 5 · 소프트웨어 2 · 바이오 1");
  // 매핑에 없는 섹터 이름은 '기타' 색
  assert.equal(sectorColor("새로운섹터"), SECTOR_COLORS[FALLBACK_SECTOR]);
  // 2열: 1~10 / 11~20
  const [l, r] = splitColumns(Array.from({ length: 20 }, (_, i) => i + 1));
  assert.deepEqual([l[0], l[9], r[0], r[9]], [1, 10, 11, 20]);
  // 섹터 막대: 하락이 없으면 기준선 왼쪽 끝, 하락은 기준선에서 왼쪽으로
  const allUp = divergingBars([2.35, 1.0, 0]);
  assert.equal(allUp.zero, 0);
  assert.equal(allUp.bars[0].width, 1);
  const mixed = divergingBars([3, -1]);
  assert.equal(mixed.zero, 0.25);
  assert.deepEqual(mixed.bars[1], { left: 0, width: 0.25, up: false });
  assert.deepEqual(mixed.bars[0], { left: 0.25, width: 0.75, up: true });
  // 07:00 KST 갱신: 전날(뉴욕) 세션, 미국 휴장일·주말이면 건너뜀
  assert.deepEqual(usSessionForKstRun("2026-12-15", usHoliday), { session: "2026-12-14", skip: null });
  assert.deepEqual(usSessionForKstRun("2026-12-26", usHoliday), { session: "2026-12-25", skip: usHoliday("2026-12-25") });
  assert.ok(usSessionForKstRun("2026-12-26", usHoliday).skip);
  assert.equal(usSessionForKstRun("2026-12-14", usHoliday).skip, "주말");
  assert.equal(usSessionForKstRun("2027-01-01", usHoliday).session, "2026-12-31");
}
console.log("v19 us-sectors ok");

// v19 수정 1회차: 외부 /api/cron 의 미국장 작업 규칙, 표시 이름 다시 입히기
{
  const { kstClock, planUsJob, parseCronJob } = await import("../src/lib/us-sectors/schedule.ts");
  const { applyKoNames, koNamesFromMap } = await import("../src/lib/us-sectors/names.ts");
  const { readFileSync } = await import("node:fs");

  // KST 변환: UTC 로 줘도 서울 날짜·시각·요일
  assert.deepEqual(kstClock(new Date("2026-12-14T22:00:00Z")), { date: "2026-12-15", hhmm: "07:00", weekday: 2 });
  assert.deepEqual(kstClock(new Date("2026-12-15T15:05:00Z")), { date: "2026-12-16", hhmm: "00:05", weekday: 3 });

  const plan = (iso: string) => planUsJob(kstClock(new Date(iso)), usHoliday);
  // 07:00 전에는 만들지 않는다(06:59 KST = 전날 21:59 UTC)
  assert.equal(plan("2026-12-14T21:59:00Z").run, false);
  assert.equal((plan("2026-12-14T21:59:00Z") as { reason: string }).reason, "before_window");
  // 07:00, 재시도 07:30·08:30, 그 뒤(16:30)에도 대상 세션은 전날(뉴욕)
  for (const iso of ["2026-12-14T22:00:00Z", "2026-12-14T22:30:00Z", "2026-12-14T23:30:00Z", "2026-12-15T07:30:00Z"]) {
    assert.deepEqual(plan(iso), { run: true, kstDate: "2026-12-15", hhmm: kstClock(new Date(iso)).hhmm, session: "2026-12-14" });
  }
  // 미국 휴장일(크리스마스 2026-12-25 세션 → 12-26 KST 아침)은 건너뜀
  const xmas = plan("2026-12-25T22:00:00Z");
  assert.equal(xmas.run, false);
  assert.equal((xmas as { reason: string }).reason, "holiday");
  assert.equal((xmas as { holiday: string }).holiday, "크리스마스");
  // 월요일 아침(KST)은 일요일 세션이라 건너뜀, 일요일 아침은 토요일 세션
  assert.equal((plan("2026-12-13T22:30:00Z") as { holiday?: string }).holiday, "주말");
  assert.equal((plan("2026-12-12T22:30:00Z") as { holiday?: string }).holiday, "주말");
  // 토요일 아침(금요일 세션)은 만든다
  assert.equal(plan("2026-12-18T22:00:00Z").run, true);

  assert.equal(parseCronJob(null), "both");
  assert.equal(parseCronJob(""), "both");
  assert.equal(parseCronJob("both"), "both");
  assert.equal(parseCronJob("us"), "us");
  assert.equal(parseCronJob("kr"), "kr");
  assert.equal(parseCronJob("US"), null);
  assert.equal(parseCronJob("all"), null);

  // 실제 매핑: ETF 91개 모두 한글 이름, 예시 이름
  const mapping = JSON.parse(readFileSync(new URL("../pipeline/us_sector_map.json", import.meta.url), "utf8"));
  const universe = JSON.parse(readFileSync(new URL("../pipeline/us_universe.json", import.meta.url), "utf8")) as { tickers: { symbol: string; groups: string[] }[] };
  const names = koNamesFromMap(mapping);
  const etfs = universe.tickers.filter((t) => t.groups.includes("etf") || t.groups.includes("leveraged"));
  assert.equal(etfs.length, 91);
  assert.deepEqual(etfs.filter((t) => !names[t.symbol]).map((t) => t.symbol), []);
  assert.equal(names.SPY, "S&P 500 ETF");
  assert.equal(names.QQQ, "나스닥100 ETF");
  assert.equal(names.SCO, "원유 숏2배");
  // 저장된 파일의 옛 이름을 화면에서 최신 한글 이름으로 바꾼다. 매핑 없는 종목은 그대로.
  const row = (symbol: string, name: string, hasKo: boolean) => ({ rank: 1, symbol, name, nameEn: name, hasKo, sector: "지수", mapped: true, close: 1, prevClose: 1, changePct: 0, volume: 1, valueUsd: 1, valueKrw: 1, isEtf: true });
  const stored = {
    session: "2026-12-11",
    valueTop: { basis: "", sectors: [], items: [row("SPY", "SPDR S&P 500", true), row("IVV", "iShares Core S&P 500 ETF", false)] },
    gainers: { basis: "", minValueUsd: 0, sectors: [], items: [row("SCO", "ProShares UltraShort Bloomberg Crude Oil", false), row("FLEX", "Flex Ltd.", false)] },
  } as unknown as Parameters<typeof applyKoNames>[0];
  const shown = applyKoNames(stored, names);
  assert.deepEqual(shown.valueTop.items.map((r) => r.name), ["S&P 500 ETF", "S&P 500 ETF"]);
  assert.deepEqual(shown.gainers.items.map((r) => [r.name, r.hasKo]), [["원유 숏2배", true], ["Flex Ltd.", false]]);
  assert.equal(stored.gainers.items[0].name, "ProShares UltraShort Bloomberg Crude Oil"); // 원본은 바꾸지 않는다
  assert.equal(applyKoNames(stored, {}), stored);
  assert.deepEqual(koNamesFromMap(null), {});
}
console.log("v19 rev1 cron/names ok");

// v19 수정 2회차: /api/cron 분기·상태 코드, 프로세스 간 파일 잠금
{
  const { parseCronJob, cronPlan, cronStatus } = await import("../src/lib/us-sectors/schedule.ts");
  const { acquireFileLock, pidAlive } = await import("../src/lib/us-sectors/lock.ts");
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const path = await import("node:path");
  const { spawn } = await import("node:child_process");
  const { readFileSync } = await import("node:fs");

  // 분기: 기본(없음)·both = 한국 + 미국, kr = 한국만, us = 미국만, 모르는 값은 null(400)
  const branch = (q: string | null) => {
    const job = parseCronJob(q);
    return job === null ? null : cronPlan(job);
  };
  assert.deepEqual(branch(null), { runKr: true, runUs: true, usOnly: false, runUsOnlyIfKrStatus: 200 });
  assert.deepEqual(branch("both"), branch(null));
  assert.deepEqual(branch("kr"), { runKr: true, runUs: false, usOnly: false, runUsOnlyIfKrStatus: 200 });
  assert.deepEqual(branch("us"), { runKr: false, runUs: true, usOnly: true, runUsOnlyIfKrStatus: 200 });
  assert.equal(branch("foo"), null);
  // 상태 코드: both/기본/kr 은 한국 결과만, 미국장 실패는 상태에 반영하지 않는다. us 는 미국장 실패면 500.
  for (const job of ["both", "kr"] as const) {
    assert.equal(cronStatus(job, 200, false), 200);
    assert.equal(cronStatus(job, 200, true), 200);
    assert.equal(cronStatus(job, 500, true), 500);
  }
  assert.equal(cronStatus("us", null, false), 500);
  assert.equal(cronStatus("us", null, true), 200);
  // route.ts 가 이 규칙을 쓰는지
  const route = readFileSync(new URL("../src/app/api/cron/route.ts", import.meta.url), "utf8");
  assert.ok(route.includes("cronPlan(job)") && route.includes("cronStatus(job, kr.status, us.ok)") && route.includes("cronStatus(job, null, us.ok)"));
  assert.ok(!route.includes("us.ok ? 200 : 500 }), { status: us.ok"));
  assert.ok(route.includes("status: 401"), "인증 실패는 그대로 401");

  // 파일 잠금
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "us-lock-"));
  const file = path.join(dir, ".us-sectors.lock");
  const first = await acquireFileLock(file);
  assert.ok(first, "첫 잠금은 잡혀야 한다");
  assert.equal(await acquireFileLock(file), null, "잡혀 있는 동안 두 번째 잠금은 실패");
  // 다른 프로세스에서도 실패해야 한다
  const child = (code: string) => new Promise<string>((resolve) => {
    const c = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", "-e", code], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    c.stdout.on("data", (d) => (out += d));
    c.on("close", () => resolve(out.trim()));
  });
  const lockUrl = new URL("../src/lib/us-sectors/lock.ts", import.meta.url).href;
  assert.equal(await child(`import("${lockUrl}").then(async (m) => console.log((await m.acquireFileLock(${JSON.stringify(file)})) ? "got" : "busy"))`), "busy");
  await first!.release();
  const again = await acquireFileLock(file);
  assert.ok(again, "풀린 뒤에는 다시 잡힌다");
  await again!.release();
  assert.equal(await fs.stat(file).catch(() => null), null, "풀면 잠금 파일이 없어진다");

  // 남은 잠금 1: 주인 프로세스가 죽음
  const deadPid = await new Promise<number>((resolve) => {
    const c = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
    c.on("close", () => resolve(c.pid!));
  });
  assert.equal(pidAlive(deadPid), false);
  await fs.writeFile(file, JSON.stringify({ pid: deadPid, at: Date.now(), id: "dead" }));
  const recovered = await acquireFileLock(file);
  assert.ok(recovered, "죽은 프로세스의 잠금은 다시 잡는다");
  // 이전 주인이 뒤늦게 release 해도 새 잠금은 지우지 않는다
  await recovered!.release();

  // 남은 잠금 2: 살아 있어도 너무 오래됨(10분 초과)
  await fs.writeFile(file, JSON.stringify({ pid: process.pid, at: Date.now() - 11 * 60_000, id: "old" }));
  const old = await acquireFileLock(file);
  assert.ok(old, "오래된 잠금은 다시 잡는다");
  // 살아 있고 최근인 잠금은 그대로 둔다
  assert.equal(await acquireFileLock(file), null);
  await old!.release();

  // 내용이 깨진 잠금: 최근이면 유지, 오래되면 회수
  await fs.writeFile(file, "");
  assert.equal(await acquireFileLock(file), null);
  const past = new Date(Date.now() - 20 * 60_000);
  await fs.utimes(file, past, past);
  const broken = await acquireFileLock(file);
  assert.ok(broken);
  await broken!.release();
  await fs.rm(dir, { recursive: true, force: true });
}
console.log("v19 rev2 cron/lock ok");

// v19.1: 같은 날 늦은 재시도, 서버 시작 때 빠진 세션 채우기, 로그의 표준 출력, /api/cron?job=us&session=
{
  const { US_RUN_SLOTS, usCronExpr, US_JOB_LATE_RETRIES, US_STARTUP_BACKFILL_SESSIONS, latestUsSession, recentUsSessions, backfillInOrder, planUsBackfill, kstClock } = await import("../src/lib/us-sectors/schedule.ts");
  const { appendSchedulerLog, redactSecrets } = await import("../src/lib/scheduler-log.ts");
  const cron = (await import("node-cron")).default;
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const path = await import("node:path");
  const { readFileSync } = await import("node:fs");
  const at = (iso: string) => kstClock(new Date(iso));

  // 시각표: 07:00·07:30·08:30 + 12:00·16:30·21:00, 모두 화~토, node-cron 이 받아들이는 식
  assert.deepEqual(US_RUN_SLOTS.map((s) => s.time), ["07:00", "07:30", "08:30", "12:00", "16:30", "21:00"]);
  assert.deepEqual([...US_JOB_LATE_RETRIES], ["12:00", "16:30", "21:00"]);
  assert.deepEqual(US_RUN_SLOTS.map((s) => usCronExpr(s.time)), ["0 7 * * 2-6", "30 7 * * 2-6", "30 8 * * 2-6", "0 12 * * 2-6", "30 16 * * 2-6", "0 21 * * 2-6"]);
  for (const slot of US_RUN_SLOTS) assert.ok(cron.validate(usCronExpr(slot.time)), slot.time);
  assert.equal(US_RUN_SLOTS.filter((s) => s.reason === "미국장 늦은 재시도").length, 3);
  // scheduler.ts 는 이 시각표를 그대로 등록하고, 서버 시작 때 세션 채우기를 부른다
  const sched = readFileSync(new URL("../src/lib/scheduler.ts", import.meta.url), "utf8");
  assert.ok(sched.includes("for (const slot of US_RUN_SLOTS)") && sched.includes("usCronExpr(slot.time)") && sched.includes('backfillRecentUsSessions("서버 시작")'));
  assert.ok(!sched.includes('hhmm >= "07:00") void ensureUsSectors'), "옛 시작 때 한 번 만들기는 세션 채우기로 바뀜");

  // 최근 3 거래일, 오래된 순. 07:00 전에는 아직 만들 시각이 안 된 세션을 뺀다
  assert.equal(US_STARTUP_BACKFILL_SESSIONS, 3);
  assert.deepEqual(recentUsSessions(at("2026-12-15T11:00:00+09:00"), usHoliday), ["2026-12-10", "2026-12-11", "2026-12-14"]);
  assert.deepEqual(recentUsSessions(at("2026-12-15T07:00:00+09:00"), usHoliday), ["2026-12-10", "2026-12-11", "2026-12-14"]);
  assert.deepEqual(recentUsSessions(at("2026-12-15T06:59:00+09:00"), usHoliday), ["2026-12-09", "2026-12-10", "2026-12-11"]);
  assert.deepEqual(recentUsSessions(at("2026-12-14T10:00:00+09:00"), usHoliday), ["2026-12-09", "2026-12-10", "2026-12-11"], "월요일 아침: 일요일 세션은 없고 금요일이 가장 최근");
  assert.deepEqual(recentUsSessions(at("2026-12-26T09:00:00+09:00"), usHoliday), ["2026-12-22", "2026-12-23", "2026-12-24"], "크리스마스 휴장은 건너뜀");
  assert.deepEqual(recentUsSessions(at("2026-11-27T10:00:00+09:00"), usHoliday), ["2026-11-23", "2026-11-24", "2026-11-25"], "추수감사절 건너뜀");
  assert.equal(latestUsSession(at("2026-12-15T11:00:00+09:00"), usHoliday), "2026-12-14");
  assert.equal(recentUsSessions(at("2026-12-15T11:00:00+09:00"), usHoliday, 1).length, 1);

  // 오래된 것부터 하나씩, 하나가 던져도 다음으로
  {
    const order: string[] = [];
    let running = 0;
    let maxRunning = 0;
    const results = await backfillInOrder(["2026-12-10", "2026-12-11", "2026-12-14"], async (session) => {
      running++;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((r) => setTimeout(r, 5));
      order.push(session);
      running--;
      if (session === "2026-12-11") throw new Error("boom");
      return session === "2026-12-10" ? "exists" : "created";
    });
    assert.deepEqual(order, ["2026-12-10", "2026-12-11", "2026-12-14"]);
    assert.equal(maxRunning, 1, "동시에 돌지 않는다");
    assert.deepEqual(results.map((r) => r.outcome ?? "error"), ["exists", "error", "created"]);
    assert.ok(results[1].error?.includes("boom"));
  }
  // job.ts: 파일이 있으면 다시 쓰지 않고(잠금 전·후 두 번 확인), 세션 채우기는 파일 잠금을 쓰는 같은 함수를 부른다
  const job = readFileSync(new URL("../src/lib/us-sectors/job.ts", import.meta.url), "utf8");
  assert.equal(job.split("existsSync(usSectorsFile(session))").length - 1, 2);
  assert.ok(job.includes("backfillInOrder(sessions, (session) => ensureUsSession(reason, session))") && job.includes("acquireFileLock(usSectorsLockFile())"));

  // /api/cron?job=us&session=YYYY-MM-DD 의 허용 규칙
  const plan = (session: string | null, iso: string) => planUsBackfill(session, new Date(iso), usHoliday);
  const now = "2026-12-15T11:00:00+09:00";
  assert.deepEqual(plan("2026-12-14", now), { ok: true, session: "2026-12-14" });
  assert.deepEqual(plan("2026-12-11", now), { ok: true, session: "2026-12-11" });
  for (const bad of [null, "", "abc", "2026-12-1", "2026-13-01", "2026-02-30", "20261214", "2026-12-14T00:00", " 2026-12-14"]) {
    const p = plan(bad, now);
    assert.ok(!p.ok && p.status === 400 && p.reason === "invalid", String(bad));
  }
  assert.deepEqual(plan("2023-12-29", now), { ok: false, status: 400, reason: "too_old", message: plan("2023-12-29", now).ok ? "" : (plan("2023-12-29", now) as { message: string }).message });
  for (const future of ["2026-12-15", "2026-12-16", "2027-01-05", "2026-12-29"]) {
    const p = plan(future, now);
    assert.ok(!p.ok && p.status === 400 && p.reason === "future", future);
  }
  // 07:00 KST 전에는 어제 세션도 아직 미래
  assert.ok(!plan("2026-12-14", "2026-12-15T06:59:00+09:00").ok);
  assert.equal((plan("2026-12-14", "2026-12-15T06:59:00+09:00") as { reason: string }).reason, "future");
  assert.ok(plan("2026-12-11", "2026-12-15T06:59:00+09:00").ok);
  // 주말·휴장일
  const sat = plan("2026-12-12", now);
  assert.ok(!sat.ok && sat.reason === "holiday" && sat.message.includes("주말"));
  assert.equal((plan("2026-12-25", now) as { reason: string }).reason, "holiday", "미래라도 휴장일이면 휴장일 사유");
  const xmas = plan("2026-12-25", "2026-12-28T10:00:00+09:00");
  assert.ok(!xmas.ok && xmas.status === 400 && xmas.reason === "holiday");
  assert.ok(plan("2026-12-24", "2026-12-28T10:00:00+09:00").ok, "조기 폐장일은 거래일");
  // route.ts: 인증이 먼저(그대로), session 은 job=us 에서만, 검증 실패는 400, 이미 있으면 덮어쓰지 않는 ensureUsSession
  const route = readFileSync(new URL("../src/app/api/cron/route.ts", import.meta.url), "utf8");
  assert.ok(route.indexOf("secretOk(request)") < route.indexOf('searchParams.get("session")'), "인증이 session 처리보다 먼저");
  assert.ok(route.includes("timingSafeEqual") && route.includes("status: 401") && route.includes("CRON_SECRET"));
  assert.ok(route.includes("planUsBackfill(sessionParam, new Date(), usHoliday)") && route.includes("status: backfill.status") && route.includes("ensureUsSession("));
  assert.ok(route.includes('job !== "us"') && route.includes("session 은 job=us 에서만"));

  // 로그: 파일과 표준 출력에 같은 줄, 비밀은 가림
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sched-log-"));
  const env = { PATH: "/usr/bin", MAGAM_ADMIN_PASSWORD: "hunter2-admin-pass", CRON_SECRET: "cron-secret-value", XAI_API_KEY: "xai-key-123456", RAILWAY_API_TOKEN: "rw-token-abcdef", SHORT_TOKEN: "abc", PORT: "3847" };
  const out: string[] = [];
  const written = await appendSchedulerLog(
    dir,
    "미국장 주도섹터 ok=false | pass=hunter2-admin-pass cron=cron-secret-value xai-key-123456 Authorization: Bearer abcdefghijklmnop.qrs\n두 번째 줄 3847",
    { out: (text) => out.push(text), now: new Date("2026-12-15T02:07:00Z"), env },
  );
  const fileText = readFileSync(path.join(dir, "scheduler.log"), "utf8");
  assert.equal(fileText, written + "\n");
  assert.ok(fileText.startsWith("2026-12-15 11:07:00 미국장 주도섹터 ok=false"));
  assert.equal(out.length, 1);
  assert.ok(out[0].startsWith("[scheduler] 2026-12-15 11:07:00 미국장"), "표준 출력에도 같은 줄");
  assert.ok(!out[0].includes("\n") && out[0].includes("두 번째 줄 3847"), "표준 출력은 한 줄 / 짧은 값·PORT 는 그대로");
  for (const secret of ["hunter2-admin-pass", "cron-secret-value", "xai-key-123456", "abcdefghijklmnop"]) {
    assert.ok(!fileText.includes(secret) && !out[0].includes(secret), secret);
  }
  assert.ok(out[0].includes("[REDACTED]"));
  assert.equal(redactSecrets("plain line", env), "plain line");
  await appendSchedulerLog(dir, "둘째", { out: (text) => out.push(text), env });
  assert.equal(readFileSync(path.join(dir, "scheduler.log"), "utf8").trim().split("\n").length, 3, "이어서 쓴다(새 줄 3개: 본문 2줄 + 둘째)");
  await fs.rm(dir, { recursive: true, force: true });
  // pipeline.ts 의 logScheduler 는 이 함수를 쓴다
  const pipe = readFileSync(new URL("../src/lib/pipeline.ts", import.meta.url), "utf8");
  assert.ok(pipe.includes("appendSchedulerLog(path.join(dataRoot(), \"logs\"), line)"));
}
console.log("v19.1 us close fallback / retries / session route ok");

// v19.1 QA 수정: 장중 종가 안내 문구(일부 / 전부), URL 이 들어간 환경 변수 값 가리기
{
  const { intradayNote, INTRADAY_NOTE, INTRADAY_NOTE_ALL } = await import("../src/lib/us-sectors/format.ts");
  const { redactSecrets } = await import("../src/lib/scheduler-log.ts");
  const base = { valueTop: { items: [] }, gainers: { items: [] }, sectorEtfs: { items: [] } } as never as { valueTop: { items: never[] }; gainers: { items: never[] }; sectorEtfs: { items: never[] } };
  assert.equal(intradayNote({ ...base, universe: { total: 609, received: 609, missing: 0, missingSample: [], intradayClose: 0 } } as never), null, "장중 종가가 없으면 안내 없음");
  assert.equal(intradayNote({ ...base, universe: { total: 609, received: 609, missing: 0, missingSample: [] } } as never), null, "옛 파일(개수 없음)");
  assert.equal(intradayNote({ ...base, universe: { total: 609, received: 609, missing: 0, missingSample: [], intradayClose: 1 } } as never), INTRADAY_NOTE);
  assert.equal(intradayNote({ ...base, universe: { total: 609, received: 600, missing: 9, missingSample: [], intradayClose: 599 } } as never), INTRADAY_NOTE, "일부만");
  assert.equal(intradayNote({ ...base, universe: { total: 609, received: 609, missing: 0, missingSample: [], intradayClose: 609 } } as never), INTRADAY_NOTE_ALL, "전부");
  assert.equal(intradayNote({ ...base, universe: { total: 609, received: 580, missing: 29, missingSample: [], intradayClose: 580 } } as never), INTRADAY_NOTE_ALL, "받은 종목 전부가 장중 종가");
  assert.equal(INTRADAY_NOTE, "일부 종가는 장 마감 직전 가격");
  assert.equal(INTRADAY_NOTE_ALL, "종가는 장 마감 직전 가격 기준");
  // 옛 파일: 개수는 없고 행에 closeSource 만 있으면 일부로 본다
  assert.equal(intradayNote({ ...base, universe: { total: 1, received: 1, missing: 0, missingSample: [] }, gainers: { items: [{ closeSource: "intraday" }] } } as never), INTRADAY_NOTE);

  const env = { DATABASE_URL: "postgres://user:pw@db.internal:5432/app", REDIS_URL: "redis://cache:6379/0", SITE_URL: "https://example.test", MAGAM_ADMIN_PASSWORD: "admin-pass-xyz" };
  const masked = redactSecrets("db=postgres://user:pw@db.internal:5432/app cache=redis://cache:6379/0 site=https://example.test pw=admin-pass-xyz", env);
  assert.ok(!masked.includes("db.internal") && !masked.includes("cache:6379") && !masked.includes("admin-pass-xyz"), masked);
  assert.ok(masked.includes("[REDACTED]"));
}
console.log("v19.1 qa intraday note / url redaction ok");

// v19.2 QA 수정: MACD 칩 라벨, 홈 마지막 타일(홀수 개) 가로 배치로 360px 홈 높이 줄이기
{
  const { readFileSync } = await import("node:fs");
  const ta = readFileSync(new URL("../src/components/technical-section.tsx", import.meta.url), "utf8");
  assert.ok(ta.includes("MACD 히스토그램 {ticker.macd?.histogramText}"), "칩 값은 히스토그램이라 라벨에 그대로 적는다");
  assert.ok(!/>MACD \{ticker\.macd/.test(ta), "'MACD +226.8' 처럼 선 값으로 읽히는 라벨을 쓰지 않는다");
  const home = readFileSync(new URL("../src/components/home-dashboard.tsx", import.meta.url), "utf8");
  assert.ok(home.includes("tiles.length % 2 === 1 && index === tiles.length - 1"), "타일이 홀수 개면 마지막 하나가 두 칸을 가로로 쓴다");
  assert.ok(home.includes("data-wide-tile") && home.includes("col-span-2"));
  // 홀수 개 규칙: 9개(미 10년물이 마지막)면 마지막만, 짝수 개면 아무도 넓히지 않는다
  const wideIndex = (count: number) => Array.from({ length: count }, (_, index) => count % 2 === 1 && index === count - 1).findIndex(Boolean);
  assert.equal(wideIndex(9), 8);
  assert.equal(wideIndex(8), -1);
}
console.log("v19.2 qa macd label / home wide tile ok");

// v19.2 3회차: 네이버 일봉 기준 유지(KRX 15:30 보정 없음) + 재확인이 화면을 함께 바꾼다
{
  const { readFileSync } = await import("node:fs");
  const ta = readFileSync(new URL("../src/components/technical-section.tsx", import.meta.url), "utf8");
  assert.ok(!ta.includes("krxClose") && !ta.includes("최근 종가 KRX"), "출처 라벨은 'pykrx · 수정주가' 로 되돌렸다");
  assert.ok(ta.includes('ticker.adjusted ? " · 수정주가" : ""'));
  const types = readFileSync(new URL("../src/lib/types.ts", import.meta.url), "utf8");
  assert.ok(!types.includes("krxClose"));
  const scheduler = readFileSync(new URL("../src/lib/scheduler.ts", import.meta.url), "utf8");
  assert.ok(scheduler.includes("screens_differ"), "화면끼리 종가가 어긋나면 재확인이 브리프를 통째로 다시 만든다");
  assert.ok(scheduler.includes('ensureInsights("종가 재생성 뒤", true)'), "재생성 뒤 실시간 인사이트도 같은 확정값으로 새로 만든다");
  assert.ok(/const result = await runPipeline\(date\);[\s\S]*?const second = result\.ok \? await runVerifyClose\(date\)/.test(scheduler), "재생성 뒤 다시 대조한다");
}
console.log("v19.2 rev3 naver basis ok");

// ── /now 수급 배지 부호 · 인사이트 오류 문구 ──
import { foreignInstitutionAlign, publicInsightErrors, sanitizeInsightError } from "../src/lib/insights/format.ts";
{
  assert.equal(foreignInstitutionAlign(1200, 3400), "같은 방향");
  assert.equal(foreignInstitutionAlign(-4074, -15424), "같은 방향");
  assert.equal(foreignInstitutionAlign(-4074, 15424), "엇갈림");
  assert.equal(foreignInstitutionAlign(4074, -15424), "엇갈림");
  assert.equal(foreignInstitutionAlign(0, 15424), "혼조");
  assert.equal(foreignInstitutionAlign(-4074, 0), "혼조");
  assert.equal(foreignInstitutionAlign(null, 100), "혼조");
  assert.equal(foreignInstitutionAlign(100, undefined), "혼조");
  assert.equal(foreignInstitutionAlign(Number.NaN, 1), "혼조");
  assert.equal(sanitizeInsightError("네이버 마켓인덱스 CLcv1(HTTPError)"), "일부 유가 데이터 지연");
  assert.equal(sanitizeInsightError("CL=F(HTTPError)"), "일부 유가 데이터 지연");
  assert.equal(sanitizeInsightError("^GSPC(HTTPError)"), "일부 해외 지표 지연");
  assert.equal(sanitizeInsightError("알 수 없는 출처(Timeout)"), "일부 해외 지표 지연");
  assert.ok(!sanitizeInsightError("네이버 마켓인덱스 CLcv1(HTTPError)").includes("CLcv1"));
  assert.ok(!sanitizeInsightError("네이버 마켓인덱스 CLcv1(HTTPError)").includes("HTTPError"));
  assert.deepEqual(publicInsightErrors(["네이버 마켓인덱스 CLcv1(HTTPError)", "CL=F(Timeout)", "^GSPC(HTTPError)"]), [
    "일부 유가 데이터 지연",
    "일부 해외 지표 지연",
  ]);
}
console.log("now flow badge and error sanitize ok");
