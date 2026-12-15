// 미국장 주도섹터 작업의 시각 규칙(순수 함수). 서버 안 스케줄러와 외부 /api/cron 이 같은 규칙을 쓴다.
import { usSessionForKstRun } from "./format.ts";

/** 이 시각(KST)부터 그날의 미국장 자료를 만든다. 미국 정규장 마감은 겨울 06:00, 서머타임 05:00 KST. */
export const US_JOB_START = "07:00";
/** 서버 안 스케줄러가 다시 보는 시각(KST). 외부 크론도 이 시각에 부르면 같은 재시도가 된다. */
export const US_JOB_RETRIES = ["07:30", "08:30"] as const;
/**
 * v19.1: 야후가 일봉 종가를 늦게 채우는 날을 위한 같은 날 늦은 재시도(KST). 파일이 이미 있으면 아무것도 하지 않는다.
 * 화~토만 돈다(월요일 아침은 미국 일요일이라 건너뜀 — 월요일 낮·저녁에 불러도 전날 세션이 주말이라 건너뛴다).
 */
export const US_JOB_LATE_RETRIES = ["12:00", "16:30", "21:00"] as const;

/** 서버 안 스케줄러가 등록하는 시각표(KST, 화~토). 이 표 하나로 cron 식과 사유 문구를 만든다. */
export const US_RUN_SLOTS: readonly { time: string; reason: string }[] = [
  { time: US_JOB_START, reason: "미국장 마감 갱신" },
  ...US_JOB_RETRIES.map((time) => ({ time, reason: "미국장 마감 재시도" })),
  ...US_JOB_LATE_RETRIES.map((time) => ({ time, reason: "미국장 늦은 재시도" })),
];

/** "HH:MM" → node-cron 식(화~토). */
export function usCronExpr(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  return `${m} ${h} * * 2-6`;
}

/** 서버를 켤 때 빠진 세션을 채우는 범위(미국 거래일 수). */
export const US_STARTUP_BACKFILL_SESSIONS = 3;

function shiftDays(ymd: string, n: number) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/**
 * 지금(KST) 기준으로 '07:00 작업이 만들었어야 할' 가장 최근 미국 세션. 07:00 이후면 어제(뉴욕) 세션, 그 전이면 그제 세션이고,
 * 그 날이 주말·휴장일이면 가장 가까운 앞선 거래일이다.
 */
export function latestUsSession(clock: KstClock, usHoliday: (ymd: string) => string | null) {
  let day = shiftDays(clock.date, clock.hhmm >= US_JOB_START ? -1 : -2);
  for (let i = 0; i < 15 && usHoliday(day); i++) day = shiftDays(day, -1);
  return day;
}

/** 서버 시작 때 확인할 최근 미국 거래일 n개(오래된 순). */
export function recentUsSessions(clock: KstClock, usHoliday: (ymd: string) => string | null, n: number = US_STARTUP_BACKFILL_SESSIONS) {
  const out: string[] = [];
  let day = latestUsSession(clock, usHoliday);
  for (let guard = 0; guard < 40 && out.length < n; guard++) {
    if (!usHoliday(day)) out.push(day);
    day = shiftDays(day, -1);
  }
  return out.reverse();
}

/** 세션들을 오래된 것부터 하나씩(동시에 돌리지 않음) 처리한다. 하나가 던져도 다음으로 간다. */
export async function backfillInOrder<T>(sessions: readonly string[], ensure: (session: string) => Promise<T>) {
  const results: { session: string; outcome?: T; error?: string }[] = [];
  for (const session of sessions) {
    try {
      results.push({ session, outcome: await ensure(session) });
    } catch (error) {
      results.push({ session, error: String(error).slice(0, 160) });
    }
  }
  return results;
}

export type BackfillPlan =
  | { ok: true; session: string }
  | { ok: false; status: 400; reason: "invalid" | "too_old" | "future" | "holiday"; message: string };

/** 휴장일 표가 2024년부터라 그 이전 날짜는 거래일 여부를 알 수 없어 받지 않는다. */
export const US_BACKFILL_EARLIEST = "2024-01-01";

/**
 * /api/cron?job=us&session=YYYY-MM-DD 가 받아도 되는 세션인가.
 * 400: 날짜 형식이 아님/없는 날짜, 2024년 이전, 주말·미국 휴장일, 아직 끝나지 않았거나 만들 시각 전인 미래 세션(latestUsSession 보다 뒤).
 */
export function planUsBackfill(session: string | null, now: Date, usHoliday: (ymd: string) => string | null): BackfillPlan {
  const bad = (reason: "invalid" | "too_old" | "future" | "holiday", message: string): BackfillPlan => ({ ok: false, status: 400, reason, message });
  if (!session || !/^\d{4}-\d{2}-\d{2}$/.test(session) || shiftDays(session, 0) !== session) return bad("invalid", "session 은 YYYY-MM-DD 형식의 실제 날짜여야 합니다.");
  if (session < US_BACKFILL_EARLIEST) return bad("too_old", `session 은 ${US_BACKFILL_EARLIEST} 이후여야 합니다(휴장일 표 범위).`);
  const closed = usHoliday(session);
  if (closed) return bad("holiday", `${session} 은 미국 휴장일(${closed})이라 세션이 없습니다.`);
  const latest = latestUsSession(kstClock(now), usHoliday);
  if (session > latest) return bad("future", `${session} 세션은 아직 끝나지 않았거나 만들 시각(07:00 KST) 전입니다. 가장 최근 세션은 ${latest} 입니다.`);
  return { ok: true, session };
}

export type KstClock = { date: string; hhmm: string; weekday: number };

/** 어떤 시각이든 서울 기준 날짜·HH:MM·요일(0=일)로 바꾼다. */
export function kstClock(now: Date = new Date()): KstClock {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  const [y, m, d] = date.split("-").map(Number);
  return { date, hhmm: `${get("hour")}:${get("minute")}`, weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}

export type UsJobPlan =
  | { run: false; reason: "before_window"; kstDate: string; hhmm: string }
  | { run: false; reason: "holiday"; kstDate: string; hhmm: string; session: string; holiday: string }
  | { run: true; kstDate: string; hhmm: string; session: string };

/**
 * 외부 크론이 부른 시각에 미국장 작업을 돌릴지 정한다.
 * - 07:00 KST 전: 미국장이 아직 끝나지 않았거나 일봉이 확정되지 않았을 수 있어 돌리지 않는다.
 * - 07:00 뒤: 전날(뉴욕) 세션을 대상으로 한다. 그 세션이 주말·미국 휴장일이면 건너뛴다(월요일 아침 = 일요일 세션 포함).
 * - 07:00·07:30·08:30 어느 때 불러도 되고, 그 뒤(예: 16:30)에 불러도 파일이 없을 때만 만든다.
 */
export function planUsJob(clock: KstClock, usHoliday: (ymd: string) => string | null): UsJobPlan {
  const { date: kstDate, hhmm } = clock;
  if (hhmm < US_JOB_START) return { run: false, reason: "before_window", kstDate, hhmm };
  const { session, skip } = usSessionForKstRun(kstDate, usHoliday);
  if (skip) return { run: false, reason: "holiday", kstDate, hhmm, session, holiday: skip };
  return { run: true, kstDate, hhmm, session };
}

/** /api/cron 의 job 값. 없으면 both(한국 브리핑 + 미국장), kr, us. 모르는 값이면 null. */
export function parseCronJob(value: string | null): "both" | "kr" | "us" | null {
  if (value === null || value === "" || value === "both") return "both";
  if (value === "kr" || value === "us") return value;
  return null;
}

export type CronJob = "both" | "kr" | "us";

/**
 * /api/cron 의 처리 순서와 상태 코드 규칙(순수 함수). route.ts 가 이 계획대로 움직인다.
 * - us: 미국장만. 실패하면 500.
 * - kr: 한국 브리핑만. 상태는 한국 결과.
 * - both(기본): 한국 브리핑 뒤, 한국 응답이 200 일 때만 미국장도 본다. 상태는 한국 결과만 따르고 미국장 실패는 본문 us.ok=false 로만 알린다.
 */
export function cronPlan(job: CronJob) {
  return {
    runKr: job !== "us",
    runUs: job !== "kr",
    usOnly: job === "us",
    /** 한국 응답이 이 상태가 아니면 미국장을 돌리지 않고 한국 응답을 그대로 돌려준다. */
    runUsOnlyIfKrStatus: 200,
  };
}

/** 응답 상태 코드. us 는 미국장 결과, 그 밖에는 한국 결과만 본다. */
export function cronStatus(job: CronJob, krStatus: number | null, usOk: boolean | null) {
  if (job === "us") return usOk === false ? 500 : 200;
  return krStatus ?? 200;
}
