import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { dataRoot } from "../paths";
import { getSeries } from "../market/series";
import { shouldLog, summarize, type Accuracy, type DayBar, type SignalRecord } from "./score";
import type { Card } from "../market/now";

const file = () => path.join(dataRoot(), "signals", "signals.jsonl");
const g = globalThis as typeof globalThis & { __magamSignalLast?: Map<string, SignalRecord> };
const lastBy = (g.__magamSignalLast ??= new Map<string, SignalRecord>());

export async function readSignals(): Promise<SignalRecord[]> {
  let text = "";
  try {
    text = await readFile(file(), "utf8");
  } catch {
    return [];
  }
  const out: SignalRecord[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as SignalRecord);
    } catch {
      // 깨진 줄은 건너뛴다
    }
  }
  return out;
}

const isKr = (symbol: string) => /\.(KS|KQ)$/.test(symbol);

function toRecord(c: Card, day: string, now: Date): SignalRecord {
  return {
    t: now.toISOString(),
    sym: c.symbol,
    name: c.name,
    mkt: isKr(c.symbol) ? "KR" : "US",
    day,
    act: c.plan.action,
    label: c.plan.label,
    price: c.price,
    cur: c.currency,
    held: Boolean(c.held),
    score: c.plan.score,
    atrPct: c.ind.atr14 && c.price ? Math.round((c.ind.atr14 / c.price) * 10000) / 100 : null,
    entry: c.plan.entry,
    target: c.plan.target,
    stop: c.plan.stop,
  };
}

let hydrated = false;
async function hydrate() {
  if (hydrated) return;
  hydrated = true;
  for (const r of await readSignals()) lastBy.set(r.sym, r);
}

/** /now 전략 신호를 기록한다. 장중(live)인 카드만, 종목별로 '처음·신호 변경·날짜 변경' 때만 남긴다. */
export async function logSignals(cards: Card[], days: { kr: string; us: string }, now = new Date()) {
  await hydrate();
  const fresh: SignalRecord[] = [];
  for (const c of cards) {
    if (!c.live || c.stale || !(c.price > 0)) continue;
    const day = isKr(c.symbol) ? days.kr : days.us;
    if (!shouldLog(lastBy.get(c.symbol), c.plan.action, day)) continue;
    const rec = toRecord(c, day, now);
    lastBy.set(c.symbol, rec);
    fresh.push(rec);
  }
  if (!fresh.length) return 0;
  await mkdir(path.dirname(file()), { recursive: true });
  await appendFile(file(), fresh.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
  return fresh.length;
}

function dayOfBar(t: number) {
  return new Date(t * 1000).toISOString().slice(0, 10);
}

const localToday = (tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** 기록 + 일봉으로 적중률을 계산한다(저장하지 않고 매번 계산 → 일봉이 정정돼도 일관). */
export async function getAccuracy(): Promise<Accuracy> {
  const records = await readSignals();
  const symbols = [...new Set(records.map((r) => r.sym))];
  const barsMap = new Map<string, DayBar[] | null>();
  await Promise.all(
    symbols.map(async (s) => {
      const series = await getSeries(s).catch(() => null);
      // 오늘 진행 중인 봉은 판정에 쓰지 않으므로 그대로 둔다(scoreOne 이 today 이전만 허용)
      barsMap.set(s, series ? series.bars.map((b) => ({ day: dayOfBar(b.t), c: b.c })) : null);
    }),
  );
  const today = { KR: localToday("Asia/Seoul"), US: localToday("America/New_York") };
  return summarize(records, (s) => barsMap.get(s) ?? null, (m) => today[m]);
}
