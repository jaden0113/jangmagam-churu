// 미국장 주도섹터 작업의 시각 규칙(순수 함수). 서버 안 스케줄러와 외부 /api/cron 이 같은 규칙을 쓴다.
import { usSessionForKstRun } from "./format.ts";

/** 이 시각(KST)부터 그날의 미국장 자료를 만든다. 미국 정규장 마감은 겨울 06:00, 서머타임 05:00 KST. */
export const US_JOB_START = "07:00";
/** 서버 안 스케줄러가 다시 보는 시각(KST). 외부 크론도 이 시각에 부르면 같은 재시도가 된다. */
export const US_JOB_RETRIES = ["07:30", "08:30"] as const;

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
