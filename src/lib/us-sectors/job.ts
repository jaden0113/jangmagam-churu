// 미국장 주도섹터 작업 본체. 서버 안 스케줄러(scheduler.ts)와 외부 /api/cron 이 함께 쓴다.
import { existsSync } from "node:fs";
import { logScheduler, runUsSectors } from "../pipeline";
import { seoulToday } from "../paths";
import { usHoliday } from "../market/calendar";
import { usSessionForKstRun } from "./format";
import { usSectorsDir, usSectorsFile } from "./data";
import { acquireFileLock } from "./lock";
import path from "node:path";
import { backfillInOrder, kstClock, planUsJob, recentUsSessions } from "./schedule";

export type UsJobOutcome =
  | { status: "before_window"; ok: true; skipped: true; kstDate: string }
  | { status: "holiday"; ok: true; skipped: true; session: string; holiday: string }
  | { status: "exists"; ok: true; skipped: true; session: string }
  | { status: "busy"; ok: true; skipped: true; session: string }
  | { status: "created" | "failed"; ok: boolean; skipped: false; session: string; code: number; message: string };

/** 잠금 파일. 결과 파일(<세션>.json)과 섞이지 않게 점으로 시작한다. */
export function usSectorsLockFile() {
  return path.join(usSectorsDir(), ".us-sectors.lock");
}

/**
 * 미국장 주도섹터: 한국 날짜의 전날(뉴욕) 세션 자료를 만든다.
 * 그 세션이 미국 휴장일(주말 포함)이면 건너뛰고, 이미 파일이 있으면 다시 받지 않는다. 실패하면 다음 호출(재시도) 때 다시 받는다.
 * kstDate 를 주지 않으면 오늘(KST).
 */
export async function ensureUsSectors(reason: string, kstDate: string = seoulToday()): Promise<UsJobOutcome> {
  return ensureUsSession(reason, usSessionForKstRun(kstDate, usHoliday).session);
}

/**
 * 세션 날짜(뉴욕)를 직접 정해 만든다. 서버 시작 때 빠진 세션 채우기와 /api/cron?job=us&session= 가 쓴다.
 * 휴장일이면 건너뛰고, 파일이 있으면 절대 다시 쓰지 않는다(잠금 잡기 전과 잡은 뒤 두 번 확인).
 */
export async function ensureUsSession(reason: string, session: string): Promise<UsJobOutcome> {
  const skip = usHoliday(session);
  if (skip) {
    await logScheduler(`${reason} 미국장 ${session} 휴장(${skip})이라 주도섹터를 만들지 않습니다.`);
    return { status: "holiday", ok: true, skipped: true, session, holiday: skip };
  }
  if (existsSync(usSectorsFile(session))) return { status: "exists", ok: true, skipped: true, session };
  // 프로세스 사이에서도 한 번에 하나만: 파일 잠금(죽은 프로세스나 10분 넘은 잠금은 남은 잠금으로 보고 다시 잡는다).
  const lock = await acquireFileLock(usSectorsLockFile());
  if (!lock) {
    await logScheduler(`${reason} 미국장 ${session} 다른 작업이 돌고 있어 건너뜁니다.`);
    return { status: "busy", ok: true, skipped: true, session };
  }
  try {
    if (existsSync(usSectorsFile(session))) return { status: "exists", ok: true, skipped: true, session };
    const result = await runUsSectors(session);
    await logScheduler(`${reason} 미국장 주도섹터 ok=${result.ok} code=${result.code} ${result.message}${result.ok ? "" : ` | ${result.stderr.replaceAll("\n", " / ").slice(0, 240)}`}`);
    return { status: result.ok ? "created" : "failed", ok: result.ok, skipped: false, session, code: result.code, message: result.message };
  } catch (error) {
    await logScheduler(`미국장 주도섹터 예외 ${String(error).slice(0, 160)}`).catch(() => undefined);
    return { status: "failed", ok: false, skipped: false, session, code: 1, message: String(error).slice(0, 160) };
  } finally {
    await lock.release();
  }
}

/** 서버를 켠 직후: 최근 미국 거래일 3개 중 파일이 없는 세션을 오래된 것부터 채운다(07:00 전이면 아직 안 끝난 세션은 뺀다). */
export async function backfillRecentUsSessions(reason: string, now: Date = new Date()) {
  const sessions = recentUsSessions(kstClock(now), usHoliday);
  const results = await backfillInOrder(sessions, (session) => ensureUsSession(reason, session));
  await logScheduler(`${reason} 최근 세션 확인 ${results.map((r) => `${r.session}=${r.outcome ? r.outcome.status : "예외"}`).join(", ")}`).catch(() => undefined);
  return results;
}

/** 외부 크론용: 지금(KST) 시각으로 07:00 전인지 먼저 보고, 아니면 ensureUsSectors 와 같은 규칙으로 돈다. */
export async function runUsSectorsFromCron(reason: string, now: Date = new Date()): Promise<UsJobOutcome> {
  const clock = kstClock(now);
  const plan = planUsJob(clock, usHoliday);
  if (!plan.run && plan.reason === "before_window") {
    await logScheduler(`${reason} ${clock.hhmm} KST 는 미국장 갱신 시각(07:00) 전이라 주도섹터를 만들지 않습니다.`);
    return { status: "before_window", ok: true, skipped: true, kstDate: clock.date };
  }
  return ensureUsSectors(reason, clock.date);
}
