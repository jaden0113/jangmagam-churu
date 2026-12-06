// 한국(KRX)·미국(NYSE) 휴장일. 데이터는 holidays.json (pipeline/make_holidays.py 가 만듦, 2024~2027).
import raw from "./holidays.json" with { type: "json" };

type Holidays = {
  range: [number, number];
  kr: Record<string, string>;
  us: Record<string, string>;
  usEarlyClose: Record<string, string>;
};
const data = raw as unknown as Holidays;

function weekdayOf(ymd: string) {
  // 0=일 ... 6=토 (날짜 문자열만으로 계산: 시간대 영향 없음)
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function isWeekend(ymd: string) {
  const w = weekdayOf(ymd);
  return w === 0 || w === 6;
}

/** 휴장 사유. 거래일이면 null. 주말은 '주말'. */
export function krHoliday(ymd: string): string | null {
  if (isWeekend(ymd)) return "주말";
  return data.kr[ymd] ?? null;
}

export function usHoliday(ymd: string): string | null {
  if (isWeekend(ymd)) return "주말";
  return data.us[ymd] ?? null;
}

export function usEarlyClose(ymd: string): string | null {
  return data.usEarlyClose[ymd] ?? null;
}

export function isKrTradingDay(ymd: string) {
  return krHoliday(ymd) === null;
}

export function addDays(ymd: string, n: number) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function nextKrTradingDay(ymd: string) {
  let next = addDays(ymd, 1);
  for (let i = 0; i < 20 && !isKrTradingDay(next); i += 1) next = addDays(next, 1);
  return next;
}

/** 이 날짜까지 데이터가 준비돼 있는가(범위 밖이면 주말만 휴장으로 본다). */
export function calendarCovers(ymd: string) {
  const year = Number(ymd.slice(0, 4));
  return year >= data.range[0] && year <= data.range[1];
}
