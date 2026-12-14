import cron from "node-cron";
import { readBrief } from "./briefs";
import { logScheduler, runFuture, runInsights, runMacro, runPipeline, runUsSectors, runVerifyClose } from "./pipeline";
import { fxAction, fxDetail } from "./fx-check";
import { insightsFile } from "./insights/data";
import { krSession, usSession } from "./market/session";
import { runMonitor } from "./monitor";
import { readMacro } from "./macro/data";
import { readdir, stat, writeFile } from "node:fs/promises";
import { macroFile } from "./macro/data";
import { existsSync } from "node:fs";
import path from "node:path";
import { briefsRoot, seoulToday } from "./paths";
import { krHoliday, usHoliday } from "./market/calendar";
import { usSessionForKstRun } from "./us-sectors/format";
import { usSectorsFile } from "./us-sectors/data";
import { takeSnapshot, todaySnapshotExists } from "./backup";
import { readFile } from "node:fs/promises";

/** pipeline/future.py 의 FUTURE_VERSION 과 같게 둔다. 올리면 서버 시작 때 오늘자 future.json 을 다시 만든다. */
const FUTURE_VERSION = 2;

const globalState = globalThis as typeof globalThis & { __magamScheduler?: boolean };

async function runCloseJob(reason: string) {
  const date = seoulToday();
  await logScheduler(`${reason} ${date}`);
  const closed = krHoliday(date);
  if (closed) {
    await logScheduler(`${date} 한국거래소 휴장일(${closed})이라 브리핑을 만들지 않습니다.`);
    void ensureFuture("휴장일 마감 스케줄");
    return;
  }
  const existing = await readBrief(date);
  if (existing) {
    await logScheduler(`${date} 브리프가 이미 있어 건너뜁니다.`);
    void ensureFuture("마감 스케줄");
    return;
  }
  const result = await runPipeline(date);
  await logScheduler(`${date} code=${result.code} ${result.message}`);
  if (result.ok) void ensureFuture("마감 직후", true);
  if (!result.ok && result.reason === "not_trading_day") {
    await logScheduler(`${date} 종가가 없습니다. 휴장이거나 시세가 아직입니다. 8분 뒤 한 번 더 확인합니다.`);
    setTimeout(() => {
      void runPipeline(date).then((retry) => logScheduler(`${date} retry code=${retry.code} ${retry.message}`));
    }, 8 * 60 * 1000);
  }
}

let closeCheckRunning = false;

/**
 * 16:30 브리프는 네이버 일봉의 '오늘 봉'이 확정되기 전 값을 쓸 수 있다(2026-12-01: 삼성전자 191,800 ↔ 확정 194,800).
 * 저녁(20:35 이후)에 저장된 모든 브리프(오늘 것은 20:35 이후)의 한국 종목 종가·전일 종가를 네이버(KRX) 일봉과 다시 대조하고,
 * 다르면 백업 스냅샷을 만든 뒤 그 날 브리프를 한 번 다시 만든다. 결과는 브리프 폴더의 close-check.json 에 남겨 반복하지 않는다.
 */
export async function ensureCloseFinal(reason: string) {
  if (closeCheckRunning) return;
  closeCheckRunning = true;
  try {
    const today = seoulToday();
    const hhmm = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
    const afterFinal = hhmm >= "20:35";
    // 저장된 모든 브리프(최근 60개)를 대조한다. 이미 대조한 날은 close-check.json 이 있어 건너뛴다.
    const stored = (await readdir(briefsRoot()).catch(() => [] as string[])).filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n)).sort().reverse().slice(0, 60);
    for (const date of stored) {
      if (date === today && !afterFinal) continue; // 오늘 봉은 20:35 이후에 확정으로 본다
      if (krHoliday(date)) continue;
      if (!(await readBrief(date))) continue;
      const marker = path.join(briefsRoot(), date, "close-check.json");
      const fxMarker = path.join(briefsRoot(), date, "fx-check.json");
      const kxDone = existsSync(marker);
      const fxDone = existsSync(fxMarker);
      if (kxDone && fxDone) continue;
      const first = await runVerifyClose(date);
      if (!first.ok) {
        await logScheduler(`${reason} ${date} 종가 대조를 못 했습니다(나중에 다시): ${first.message.slice(0, 160)}`);
        continue;
      }
      // 원/달러(하나은행 고시): 다음 영업일 행이 생겨 확정된 뒤에만 대조한다(그 전에는 wait). 한 번만 고친다.
      const fxAct = fxDone ? "done" : fxAction(first.fx);
      const needKx = !kxDone && (first.mismatches.length > 0 || first.stale.length > 0);
      const needFx = fxAct === "regenerate";
      if (!kxDone && !needKx) {
        await writeFile(marker, JSON.stringify({ checkedAt: new Date().toISOString(), ok: true, regenerated: false }), "utf8");
        await logScheduler(`${reason} ${date} 종가 대조 일치`);
      }
      if (!fxDone && fxAct === "done") {
        await writeFile(fxMarker, JSON.stringify({ checkedAt: new Date().toISOString(), ok: true, regenerated: false, state: first.fx?.state }), "utf8");
        if (first.fx?.state === "ok") await markBriefFxFinal(date);
        await logScheduler(`${reason} ${date} 원/달러 고시 대조 ${first.fx?.state === "ok" ? "일치" : "해당 없음"}`);
      } else if (!fxDone && fxAct === "wait") {
        await logScheduler(`${reason} ${date} 원/달러 고시는 아직 진행 중(다음 영업일 행이 생기면 확정)이라 나중에 다시 대조합니다.`);
      }
      if (!needKx && !needFx) continue;
      const detail = [...first.mismatches.map((m) => `${m.id} ${m.briefClose}→${m.naverClose}(전일 ${m.briefPrevClose}→${m.naverPrevClose})`), ...(needFx && first.fx ? [fxDetail(first.fx)] : []), ...first.stale].join(", ");
      await logScheduler(`${reason} ${date} 종가가 네이버와 다르거나 옛 해시태그가 남아 있습니다: ${detail}. 백업 후 다시 만듭니다.`);
      const snap = await takeSnapshot();
      await logScheduler(`종가 재확인 전 백업 ${snap.message}`);
      const result = await runPipeline(date);
      await logScheduler(`${date} 다시 생성 code=${result.code} ${result.message}`);
      const second = result.ok ? await runVerifyClose(date) : null;
      const remaining = second ? second.mismatches.length + second.stale.length : first.mismatches.length + first.stale.length;
      const fxRemaining = needFx ? (second && second.fx?.state !== "mismatch" ? 0 : 1) : 0;
      if (!kxDone) await writeFile(marker, JSON.stringify({ checkedAt: new Date().toISOString(), ok: remaining === 0, regenerated: result.ok, before: first.mismatches, stale: first.stale, remaining }), "utf8");
      if (needFx) await writeFile(fxMarker, JSON.stringify({ checkedAt: new Date().toISOString(), ok: fxRemaining === 0, regenerated: result.ok, before: first.fx, remaining: fxRemaining }), "utf8");
      if (result.ok && date === today) void ensureFuture("종가 재생성 뒤", true);
      if (remaining || fxRemaining) await logScheduler(`${date} 다시 만든 뒤에도 ${remaining + fxRemaining}건이 다릅니다. 더 시도하지 않습니다.`);
    }
    if (afterFinal && !krHoliday(today) && (await readBrief(today))) await refillInsights(today, reason);
  } catch (error) {
    await logScheduler(`종가 대조 예외 ${String(error).slice(0, 200)}`).catch(() => undefined);
  } finally {
    closeCheckRunning = false;
  }
}

/**
 * 16:30 브리프에는 그날의 외국인·기관 확정 수급이 아직 없을 수 있다(네이버 집계가 늦음). 저녁 재확인 때 '누가 샀나' 줄이 비어 있으면
 * 그 날 브리프를 한 번만 다시 만든다(백업 후). 결과는 insights-refill.json 에 남겨 반복하지 않는다.
 */

/** 종가 대조가 일치해 다시 만들지 않을 때, data.json 의 fx.final 만 확정으로 고친다(값은 그대로). */
async function markBriefFxFinal(date: string) {
  const file = path.join(briefsRoot(), date, "data.json");
  try {
    const data = JSON.parse(await readFile(file, "utf8")) as { fx?: { final?: boolean; checkedAt?: string } };
    if (!data.fx || data.fx.final !== false) return;
    data.fx = { ...data.fx, final: true, checkedAt: new Date().toISOString() };
    await writeFile(file, `${JSON.stringify(data, null, 2)}\n`, "utf8");
    await logScheduler(`${date} 원/달러 고시가 확정되어 잠정 표시를 해제합니다(값은 그대로).`);
  } catch (error) {
    await logScheduler(`${date} 원/달러 확정 표시를 고치지 못했습니다: ${String(error).slice(0, 120)}`);
  }
}

async function refillInsights(date: string, reason: string) {
  const marker = path.join(briefsRoot(), date, "insights-refill.json");
  if (existsSync(marker)) return;
  const data = JSON.parse(await readFile(path.join(briefsRoot(), date, "data.json"), "utf8").catch(() => "{}")) as { insights?: { missing?: string[] } };
  const missing = data.insights?.missing ?? [];
  if (!missing.some((m) => m.includes("수급"))) {
    if (data.insights) await writeFile(marker, JSON.stringify({ checkedAt: new Date().toISOString(), regenerated: false }), "utf8");
    return;
  }
  const snap = await takeSnapshot();
  await logScheduler(`${reason} ${date} 수급 줄이 비어 있어 다시 만듭니다. 백업 ${snap.message}`);
  const result = await runPipeline(date);
  await logScheduler(`${date} 인사이트 보강 code=${result.code} ${result.message}`);
  await writeFile(marker, JSON.stringify({ checkedAt: new Date().toISOString(), regenerated: result.ok }), "utf8");
  if (result.ok && date === seoulToday()) void ensureFuture("인사이트 보강 뒤", true);
}

let futureRunning = false;

async function futureIsCurrent(file: string) {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as { version?: number };
    return (parsed.version ?? 1) >= FUTURE_VERSION;
  } catch {
    return false;
  }
}

/** 오늘 날짜의 future.json이 없으면 만든다(서버 시작 때와 마감 작업 뒤). 이미 돌고 있으면 건너뜀. */
export async function ensureFuture(reason: string, force = false) {
  if (futureRunning) return;
  const date = seoulToday();
  const file = path.join(briefsRoot(), date, "future.json");
  if (!force && existsSync(file) && (await futureIsCurrent(file))) return;
  futureRunning = true;
  try {
    await logScheduler(`${reason} 미래 분석 시작 ${date}`);
    const result = await runFuture(date);
    await logScheduler(`${date} future ok=${result.ok} ${result.message}${result.ok ? "" : ` | ${result.stderr.replaceAll("\n", " / ").slice(0, 300)}`}`);
  } catch (error) {
    await logScheduler(`future 예외 ${String(error).slice(0, 200)}`).catch(() => undefined);
  } finally {
    futureRunning = false;
  }
}

let macroRunning = false;

/** 미국 지표 자료: 발표 전후(-12시간 ~ +3시간)는 5분, 그 밖에는 3시간마다 새로 만든다. */
export async function ensureMacro(reason: string, force = false) {
  if (macroRunning) return;
  try {
    const age = await stat(macroFile()).then((s) => Date.now() - s.mtimeMs).catch(() => Infinity);
    const data = await readMacro().catch(() => null);
    const near = (data?.events ?? []).some((e) => e.releaseMs - Date.now() < 12 * 3600_000 && Date.now() - e.releaseMs < 3 * 3600_000);
    // 발표 뒤 실제치가 아직 안 올라온 지표(status pending)는 36시간 동안 10분마다 다시 시도한다(FRED 가 늦게 올리거나 일시 오류일 때)
    const waiting = (data?.events ?? []).some((e) => e.status === "pending" && Date.now() - e.releaseMs < 36 * 3600_000);
    const limit = near ? 4 * 60_000 : waiting ? 10 * 60_000 : 3 * 3600_000;
    if (!force && age < limit) return;
    macroRunning = true;
    const result = await runMacro();
    await logScheduler(`${reason} 지표 자료 ok=${result.ok} ${result.message}${result.ok ? "" : ` | ${result.stderr.replaceAll("\n", " / ").slice(0, 240)}`}`);
  } catch (error) {
    await logScheduler(`지표 자료 예외 ${String(error).slice(0, 160)}`).catch(() => undefined);
  } finally {
    macroRunning = false;
  }
}

let insightsRunning = false;

/** 인사이트 스냅샷: 한국·미국 장 중에는 10분, 그 밖에는 60분마다 새로 만든다(force 는 마감 직후 수급 기록용). */
export async function ensureInsights(reason: string, force = false) {
  if (insightsRunning) return;
  try {
    const now = new Date();
    const open = krSession(now).open || usSession(now).open;
    const age = await stat(insightsFile()).then((s) => Date.now() - s.mtimeMs).catch(() => Infinity);
    if (!force && age < (open ? 10 : 60) * 60_000) return;
    insightsRunning = true;
    const result = await runInsights();
    await logScheduler(`${reason} 인사이트 ok=${result.ok} ${result.message}${result.ok ? "" : ` | ${result.stderr.replaceAll("\n", " / ").slice(0, 240)}`}`);
  } catch (error) {
    await logScheduler(`인사이트 예외 ${String(error).slice(0, 160)}`).catch(() => undefined);
  } finally {
    insightsRunning = false;
  }
}

let usSectorsRunning = false;

/**
 * 미국장 주도섹터: 미국 정규장이 끝난 뒤(겨울 06:00, 서머타임 05:00 KST) 07:00 KST 에 전날(뉴욕) 세션 자료를 한 번 만든다.
 * 그 세션이 미국 휴장일(주말 포함)이면 건너뛰고, 이미 파일이 있으면 다시 받지 않는다. 장중 갱신은 하지 않는다.
 */
export async function ensureUsSectors(reason: string) {
  if (usSectorsRunning) return;
  const { session, skip } = usSessionForKstRun(seoulToday(), usHoliday);
  if (skip) {
    await logScheduler(`${reason} 미국장 ${session} 휴장(${skip})이라 주도섹터를 만들지 않습니다.`);
    return;
  }
  if (existsSync(usSectorsFile(session))) return;
  usSectorsRunning = true;
  try {
    const result = await runUsSectors(session);
    await logScheduler(`${reason} 미국장 주도섹터 ok=${result.ok} code=${result.code} ${result.message}${result.ok ? "" : ` | ${result.stderr.replaceAll("\n", " / ").slice(0, 240)}`}`);
  } catch (error) {
    await logScheduler(`미국장 주도섹터 예외 ${String(error).slice(0, 160)}`).catch(() => undefined);
  } finally {
    usSectorsRunning = false;
  }
}

export function startScheduler() {
  if (globalState.__magamScheduler) return;
  if (process.env.ENABLE_SCHEDULER === "false") return;
  globalState.__magamScheduler = true;
  cron.schedule("30 16 * * 1-5", () => {
    void runCloseJob("장마감 스케줄");
  }, { timezone: "Asia/Seoul" });
  cron.schedule("35 20 * * 1-5", () => {
    void ensureCloseFinal("저녁 재확인");
  }, { timezone: "Asia/Seoul" });
  // 하나은행 고시는 다음 영업일이 시작돼야 전날 값이 확정된다 → 아침에 원/달러를 다시 대조한다
  // 09:30 에 다음 영업일 행이 아직 없으면(잠정) 기다렸다가 10:30·12:00 에 다시 본다. 확정(다음 영업일 행 생성) 전에는 고치지 않는다.
  cron.schedule("30 9,10 * * 1-5", () => {
    void ensureCloseFinal("아침 고시 확정 재확인");
  }, { timezone: "Asia/Seoul" });
  cron.schedule("0 12 * * 1-5", () => {
    void ensureCloseFinal("낮 고시 확정 재확인");
  }, { timezone: "Asia/Seoul" });
  cron.schedule("0 7 * * *", () => {
    void ensureFuture("아침 갱신");
  }, { timezone: "Asia/Seoul" });
  // 미국장 주도섹터: 07:00 에 만들고, 실패했거나 야후 일봉이 늦으면 07:30·08:30 에 한 번씩 더 본다(파일이 있으면 건너뜀).
  // 월요일 아침(KST)은 미국 일요일이라 화~토만 돈다. 휴장일은 ensureUsSectors 가 건너뛴다.
  cron.schedule("0,30 7 * * 2-6", () => {
    void ensureUsSectors("미국장 마감 갱신");
  }, { timezone: "Asia/Seoul" });
  cron.schedule("30 8 * * 2-6", () => {
    void ensureUsSectors("미국장 마감 재시도");
  }, { timezone: "Asia/Seoul" });
  // 장중 감시(전략 신호 기록·푸시 알림)와 미국 지표 자료 갱신: 5분마다
  cron.schedule("*/5 * * * *", () => {
    void ensureMacro("정기 갱신").then(() => ensureInsights("정기 갱신")).then(() => runMonitor());
  }, { timezone: "Asia/Seoul" });
  // 장 마감 직후 투자자별 순매수 확정치를 일별 기록으로 남긴다(15:40 이후의 값만 기록). 한 번 더 안전하게 16:40.
  cron.schedule("45 15 * * 1-5", () => {
    void ensureInsights("마감 직후 수급 기록", true);
  }, { timezone: "Asia/Seoul" });
  cron.schedule("40 16 * * 1-5", () => {
    void ensureInsights("마감 후 수급 재기록", true);
  }, { timezone: "Asia/Seoul" });
  setTimeout(() => void ensureInsights("서버 시작", true), 50_000);
  setTimeout(() => void ensureMacro("서버 시작", true), 30_000);
  setTimeout(() => void ensureCloseFinal("서버 시작"), 90_000);
  // 서버를 켠 직후 오늘 아침(07:00 이후) 만들었어야 할 미국장 주도섹터가 없으면 한 번 만든다. 07:00 전에는 미국장이 끝나지 않았을 수 있어 기다린다.
  setTimeout(() => {
    const hhmm = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
    if (hhmm >= "07:00") void ensureUsSectors("서버 시작");
  }, 70_000);
  // 하루 한 번 스냅샷(브리핑이 만들어진 뒤인 17:10 KST). 7개 순환.
  cron.schedule("10 17 * * *", () => {
    void takeSnapshot().then((r) => logScheduler(`백업 스냅샷 ${r.message}`));
  }, { timezone: "Asia/Seoul" });
  // 서버를 켠 직후 오늘자 스냅샷이 없으면 한 번 만든다.
  setTimeout(() => {
    if (!todaySnapshotExists()) void takeSnapshot().then((r) => logScheduler(`백업 스냅샷(시작) ${r.message}`));
  }, 45_000);
  console.log("마감 스케줄 등록: 월–금 16:30 Asia/Seoul");
  // 서버를 켠 직후 오늘자 미래 분석이 없으면 백그라운드에서 한 번 만든다(몇 분 걸릴 수 있음).
  setTimeout(() => void ensureFuture("서버 시작"), 20_000);
}
