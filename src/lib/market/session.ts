// 장 상태(한국 정규장·시간외, 미국 장)를 시계만으로 계산. 휴장일은 calendar.ts(holidays.json)로 판정한다.

import { addDays, krHoliday, nextKrTradingDay, usEarlyClose, usHoliday } from "./calendar.ts";

export type SessionState = "holiday" | "weekend" | "pre" | "premarket" | "regular" | "after_close" | "after_single" | "closed";

export type SessionInfo = {
  market: "KR" | "US";
  state: SessionState;
  label: string;
  detail: string;
  /** 지금 '정규장 진행 중'인가 */
  open: boolean;
};

function parts(date: Date, timeZone: string) {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
  });
  const map: Record<string, string> = {};
  for (const p of f.formatToParts(date)) map[p.type] = p.value;
  return {
    y: Number(map.year),
    mo: Number(map.month),
    d: Number(map.day),
    h: Number(map.hour) % 24,
    mi: Number(map.minute),
    weekday: map.weekday,
  };
}

const hm = (h: number, m: number) => h * 60 + m;

const ymdOf = (p: { y: number; mo: number; d: number }) =>
  `${p.y}-${String(p.mo).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
const KO_DAY = ["일", "월", "화", "수", "목", "금", "토"];
function shortDate(ymd: string) {
  const [y, m, d] = ymd.split("-").map(Number);
  return `${m}/${d}(${KO_DAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]})`;
}

export function krSession(now = new Date()): SessionInfo {
  const p = parts(now, "Asia/Seoul");
  const t = hm(p.h, p.mi);
  const today = ymdOf(p);
  const reason = krHoliday(today);
  if (reason === "주말") {
    return { market: "KR", state: "weekend", label: "주말 휴장", detail: `다음 정규장: ${shortDate(nextKrTradingDay(today))} 09:00(KST)`, open: false };
  }
  if (reason) {
    return {
      market: "KR",
      state: "holiday",
      label: `휴장(${reason})`,
      detail: `한국거래소 휴장일 · 다음 정규장: ${shortDate(nextKrTradingDay(today))} 09:00(KST)`,
      open: false,
    };
  }
  if (t < hm(8, 30)) return { market: "KR", state: "pre", label: "장 시작 전", detail: "정규장 09:00 시작(KST)", open: false };
  if (t < hm(9, 0)) return { market: "KR", state: "premarket", label: "장전 시간외", detail: "08:30~09:00 · 정규장 09:00 시작", open: false };
  if (t < hm(15, 20)) {
    return { market: "KR", state: "regular", label: "정규장 진행 중", detail: "09:00~15:30(KST) · 15:20부터 종가 단일가", open: true };
  }
  if (t < hm(15, 30)) return { market: "KR", state: "regular", label: "종가 단일가 매매", detail: "15:20~15:30(KST) · 곧 장 마감", open: true };
  if (t < hm(15, 40)) return { market: "KR", state: "after_close", label: "장 마감", detail: "시간외 종가 15:40~16:00", open: false };
  if (t < hm(16, 0)) return { market: "KR", state: "after_close", label: "시간외 종가", detail: "15:40~16:00(KST) · 당일 종가로 체결", open: false };
  if (t < hm(18, 0)) return { market: "KR", state: "after_single", label: "시간외 단일가", detail: "16:00~18:00(KST) · 10분 단위, 종가 ±10%", open: false };
  return { market: "KR", state: "closed", label: "장 마감", detail: "다음 정규장 09:00(KST)", open: false };
}

function nextUsTradingDay(ymd: string) {
  let next = addDays(ymd, 1);
  for (let i = 0; i < 20 && usHoliday(next) !== null; i += 1) next = addDays(next, 1);
  return next;
}

function etInstantToKst(y: number, mo: number, d: number, h: number, mi: number) {
  // ET(뉴욕) 시각을 UTC로: 오프셋은 -5h/-4h 중 그 시각에 맞는 쪽을 찾는다.
  for (const offset of [5, 4]) {
    const utc = new Date(Date.UTC(y, mo - 1, d, h + offset, mi));
    const back = parts(utc, "America/New_York");
    if (back.h === h && back.mi === mi && back.d === d) {
      const kst = parts(utc, "Asia/Seoul");
      return `${String(kst.h).padStart(2, "0")}:${String(kst.mi).padStart(2, "0")}`;
    }
  }
  return "";
}

export function usSession(now = new Date()): SessionInfo {
  const p = parts(now, "America/New_York");
  const t = hm(p.h, p.mi);
  const open = etInstantToKst(p.y, p.mo, p.d, 9, 30);
  const close = etInstantToKst(p.y, p.mo, p.d, 16, 0);
  const today = ymdOf(p);
  const early = usEarlyClose(today);
  const closeEt = early ? hm(13, 0) : hm(16, 0);
  const closeKst = early ? etInstantToKst(p.y, p.mo, p.d, 13, 0) : close;
  const range = `정규장 한국시간 ${open}~${closeKst}(다음날)${early ? ` · 조기 폐장(${early})` : ""}`;
  const reason = usHoliday(today);
  if (reason === "주말") return { market: "US", state: "weekend", label: "주말 휴장", detail: range, open: false };
  if (reason) {
    return { market: "US", state: "holiday", label: `휴장(${reason})`, detail: `뉴욕증권거래소 휴장일 · 다음 거래일 ${shortDate(nextUsTradingDay(today))}(현지)`, open: false };
  }
  if (t < hm(4, 0)) return { market: "US", state: "closed", label: "장 시작 전", detail: range, open: false };
  if (t < hm(9, 30)) return { market: "US", state: "premarket", label: "프리마켓", detail: `04:00~09:30(ET) · ${range}`, open: false };
  if (t < closeEt) return { market: "US", state: "regular", label: "정규장 진행 중", detail: range, open: true };
  if (t < (early ? hm(17, 0) : hm(20, 0))) return { market: "US", state: "after_close", label: "애프터마켓", detail: `${early ? "13:00~17:00" : "16:00~20:00"}(ET) · ${range}`, open: false };
  return { market: "US", state: "closed", label: "장 마감", detail: range, open: false };
}
