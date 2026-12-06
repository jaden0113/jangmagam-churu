// 장중 감시 작업(5분마다): 전략 신호 기록 + 푸시 알림. 휴장일·장 마감 시간에는 가격 알림을 내지 않는다.
import { loadNow } from "./market/now";
import { krSession, usSession } from "./market/session";
import { usHoliday } from "./market/calendar";
import { readMacro } from "./macro/data";
import { logScheduler } from "./pipeline";
import { logSignals } from "./signals/store";
import { cardNotices, filterNew, jpyNotice, rateNotice, releaseNotices, type Notice } from "./push/rules";
import { readInsights } from "./insights/data";
import { sendNotice, pushConfigured } from "./push/send";
import { listSubs, markSent, readPrefs, readRateState, readSent, writeRateState } from "./push/store";

let running = false;

const todayIn = (tz: string, now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

export async function runMonitor(now = new Date()) {
  if (running) return;
  running = true;
  try {
    const kr = krSession(now);
    const us = usSession(now);
    const macro = await readMacro().catch(() => null);
    const events = macro?.events ?? [];
    const releaseSoon = events.some((e) => e.releaseMs - now.getTime() > 0 && e.releaseMs - now.getTime() <= 31 * 60_000);
    const marketOpen = kr.open || us.open;
    // 미국 10년물 5% 돌파·이탈: 인사이트 스냅샷이 30분 안에 갱신된 것일 때만 판단한다(오래된 값으로 알리지 않는다).
    const insights = await readInsights().catch(() => null);
    const fresh30 = insights && now.getTime() - insights.generatedMs < 30 * 60_000;
    const u10 = fresh30 ? insights.rates.us10y : null;
    let rateNote: Notice | null = null;
    if (u10) {
      const prevState = await readRateState();
      const verdict = rateNotice(u10.value, u10.asOf, prevState, await readPrefs());
      rateNote = verdict.notice;
      if (verdict.next && verdict.next !== prevState) await writeRateState(verdict.next);
    }
    // 원/엔 급변: 장외 시간에는 인사이트가 1시간마다 갱신되므로 70분 안의 스냅샷만 쓴다(하나은행 고시 영업일·방향마다 한 번).
    const fresh70 = insights && now.getTime() - insights.generatedMs < 70 * 60_000;
    const jpyNote = fresh70 ? jpyNotice(insights.fxCross?.jpykrw ?? null, await readPrefs(), now.getTime()) : null;
    if (!marketOpen && !releaseSoon && !rateNote && !jpyNote) return;

    const days = { kr: todayIn("Asia/Seoul", now), us: todayIn("America/New_York", now) };
    const prefs = await readPrefs();
    const notices: Notice[] = [];

    if (marketOpen) {
      const payload = await loadNow({ personal: true });
      const logged = await logSignals(payload.cards, days, now).catch(() => 0);
      if (logged) await logScheduler(`전략 신호 ${logged}건 기록`);
      notices.push(...cardNotices(payload.cards, days, prefs));
    }
    notices.push(...releaseNotices(events, now.getTime(), prefs, (d) => usHoliday(d) !== null));
    if (rateNote) notices.push(rateNote);
    if (jpyNote) notices.push(jpyNote);

    if (!notices.length || !pushConfigured()) return;
    if ((await listSubs()).length === 0) return;
    const fresh = filterNew(notices, await readSent());
    for (const notice of fresh) {
      const result = await sendNotice(notice);
      // 어떤 알림인지(종류·종목)만 기록하고 구독 정보는 남기지 않는다
      await logScheduler(`푸시 ${notice.category} ${notice.key} → 성공 ${result.sent}, 만료 ${result.removed}, 실패 ${result.failed}`);
      if (result.sent > 0 || result.removed > 0) await markSent([notice.key]);
    }
  } catch (error) {
    await logScheduler(`감시 작업 예외 ${String(error).slice(0, 160)}`).catch(() => undefined);
  } finally {
    running = false;
  }
}
