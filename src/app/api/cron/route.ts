import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { readBrief } from "@/lib/briefs";
import { logScheduler, runPipeline } from "@/lib/pipeline";
import { isDate, seoulToday } from "@/lib/paths";
import { krHoliday } from "@/lib/market/calendar";
import { runUsSectorsFromCron, type UsJobOutcome } from "@/lib/us-sectors/job";
import { cronPlan, cronStatus, parseCronJob } from "@/lib/us-sectors/schedule";

function secretOk(request: Request) {
  const expected = process.env.CRON_SECRET || "";
  const header = request.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!expected || !token || token.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}

/**
 * 외부 크론(ENABLE_SCHEDULER=false 인 서버 이전 대비).
 * - job 없음(또는 both): 예전처럼 한국 브리핑을 만들고, 함께 미국장 주도섹터도 본다.
 * - job=kr: 한국 브리핑만. job=us: 미국장 주도섹터만(실패하면 500).
 * - 기본·both 의 HTTP 상태 코드는 한국 브리핑 결과만 따르고, 미국장 결과는 본문 us 에 담는다.
 * 미국장은 서버 안 스케줄러와 같은 규칙이다: 07:00 KST 전에는 만들지 않고, 전날(뉴욕) 세션이 휴장(주말 포함)이면 건너뛰고,
 * 파일이 있으면 건너뛴다. 07:00 뒤 07:30·08:30 등에 다시 부르면 파일이 없을 때만 다시 만든다(재시도).
 */
async function run(request: Request) {
  if (!secretOk(request)) {
    return NextResponse.json({ ok: false, message: "인증되지 않았습니다." }, { status: 401 });
  }
  const job = parseCronJob(new URL(request.url).searchParams.get("job"));
  if (!job) {
    return NextResponse.json({ ok: false, message: "job 은 kr, us, both 중 하나여야 합니다." }, { status: 400 });
  }
  const plan = cronPlan(job);
  if (plan.usOnly) {
    const us = await runUsSectorsFromCron("cron 미국장");
    return NextResponse.json({ ok: us.ok, us }, { status: cronStatus(job, null, us.ok) });
  }
  const kr = await runKr(request);
  if (!plan.runUs || kr.status !== plan.runUsOnlyIfKrStatus) return kr;
  const body = (await kr.json()) as Record<string, unknown>;
  const us: UsJobOutcome = await runUsSectorsFromCron("cron 미국장");
  // 상태 코드는 한국 브리핑 결과만 따른다(예전 외부 크론과 같게). 미국장 실패는 본문의 us.ok=false 로만 알린다.
  return NextResponse.json({ ...body, us }, { status: cronStatus(job, kr.status, us.ok) });
}

async function runKr(request: Request) {
  const url = new URL(request.url);
  const requested = url.searchParams.get("date") || seoulToday();
  if (!isDate(requested)) {
    return NextResponse.json({ ok: false, message: "날짜 형식이 아닙니다." }, { status: 400 });
  }
  const force = url.searchParams.get("force") === "1";
  const closed = krHoliday(requested);
  if (!force && closed) {
    await logScheduler(`cron ${requested} 휴장일(${closed})이라 건너뜀`);
    return NextResponse.json({ ok: true, skipped: true, holiday: closed, date: requested });
  }
  if (!force && (await readBrief(requested))) {
    await logScheduler(`cron ${requested} 이미 있음`);
    return NextResponse.json({ ok: true, skipped: true, date: requested });
  }
  const result = await runPipeline(requested);
  await logScheduler(`cron ${requested} code=${result.code} ${result.message}`);
  return NextResponse.json(result, { status: result.ok ? 200 : result.code === 2 ? 200 : 500 });
}

export async function POST(request: Request) {
  return run(request);
}

export async function GET(request: Request) {
  return run(request);
}
