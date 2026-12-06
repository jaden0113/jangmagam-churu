import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { readBrief } from "@/lib/briefs";
import { logScheduler, runPipeline } from "@/lib/pipeline";
import { isDate, seoulToday } from "@/lib/paths";
import { krHoliday } from "@/lib/market/calendar";

function secretOk(request: Request) {
  const expected = process.env.CRON_SECRET || "";
  const header = request.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!expected || !token || token.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}

async function run(request: Request) {
  if (!secretOk(request)) {
    return NextResponse.json({ ok: false, message: "인증되지 않았습니다." }, { status: 401 });
  }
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
