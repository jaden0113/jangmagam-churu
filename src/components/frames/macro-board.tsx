"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { fmtMetric, kstLabel, liveStatus, pickNextAndLast, type MacroData, type MacroEvent, type MacroMetric, type ReactionItem } from "@/lib/macro/format";
import type { InsightsData } from "@/lib/insights/format";
import { RatesStrip } from "./insight-panels";
import { Pill, SectionTitle } from "./ui";

type Payload = { ok: boolean; serverMs: number; data: MacroData | null };

/** 서버 시계와 기기 시계 차이를 보정한 '지금'. */
function useMacro(initial: MacroData | null, initialServerMs: number) {
  const [data, setData] = useState<MacroData | null>(initial);
  const [offset, setOffset] = useState(0); // 서버 - 기기
  const [now, setNow] = useState(initialServerMs);
  useEffect(() => {
    let alive = true;
    const pull = async () => {
      try {
        const body = (await (await fetch("/api/macro", { cache: "no-store" })).json()) as Payload;
        if (!alive || !body.ok) return;
        setOffset(body.serverMs - Date.now());
        if (body.data) setData(body.data);
      } catch {
        // 오프라인이면 마지막 값을 유지
      }
    };
    void pull();
    const poll = setInterval(() => {
      if (document.visibilityState === "visible") void pull();
    }, 60_000);
    const tick = setInterval(() => setNow(Date.now() + offset), 1000);
    return () => {
      alive = false;
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [offset]);
  return { data, now };
}

export function formatCountdown(ms: number) {
  if (ms <= 0) return "발표 시각";
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  if (d >= 1) return `D-${d} ${p(h)}:${p(m)}:${p(sec)}`;
  return `${p(h)}:${p(m)}:${p(sec)}`;
}

function statusPill(e: MacroEvent, now: number) {
  const st = liveStatus(e, now);
  if (st === "upcoming") return <Pill tone="gold">{formatCountdown(e.releaseMs - now)}</Pill>;
  if (st === "pending") return <Pill tone="amber">발표됨 · 실제치 집계 중</Pill>;
  if (st === "released_no_actual") return <Pill>발표됨 · 실제치 확인 불가</Pill>;
  return <Pill tone="muted">발표 완료</Pill>;
}

function Num({ m, value, signed = false }: { m: MacroMetric; value: number | null; signed?: boolean }) {
  const text = fmtMetric(value, m, signed);
  return text ? <span className="tabular-nums">{text}</span> : <span className="text-muted-foreground/60">–</span>;
}

function MetricTable({ e, now }: { e: MacroEvent; now: number }) {
  const released = liveStatus(e, now) !== "upcoming";
  return (
    <div className="overflow-x-auto">
    <table className="mt-2 w-full text-[0.8125rem]">
      <thead>
        <tr className="text-left text-[10.5px] text-muted-foreground">
          <th className="py-1 pr-2 font-normal">항목</th>
          <th className="py-1 pr-2 text-right font-normal">예상</th>
          <th className="py-1 pr-2 text-right font-normal">직전</th>
          {released ? <th className="py-1 pr-2 text-right font-normal">실제</th> : null}
          {released ? <th className="py-1 text-right font-normal">서프라이즈</th> : null}
        </tr>
      </thead>
      <tbody>
        {e.metrics.map((m) => (
          <tr key={m.key} className="border-t border-border/70 align-top">
            <td className="py-2 pr-2">{m.label}</td>
            <td className="py-2 pr-2 text-right">
              <Num m={m} value={m.consensus} />
            </td>
            <td className="py-2 pr-2 text-right text-muted-foreground">
              <Num m={m} value={m.previous} />
            </td>
            {released ? (
              <td className="py-2 pr-2 text-right font-semibold">
                <Num m={m} value={m.actual} />
              </td>
            ) : null}
            {released ? (
              <td className="py-2 text-right">
                {m.verdict ? (
                  <span className={m.verdict === "부합" ? "text-muted-foreground" : "font-semibold text-gold"}>
                    {m.verdict === "상회" ? "▲ " : m.verdict === "하회" ? "▼ " : ""}
                    {m.verdict}
                    {m.surprise !== null && m.surprise !== 0 ? (
                      <span className="ml-1 tabular-nums">{fmtMetric(m.surprise, m, true)}</span>
                    ) : null}
                  </span>
                ) : (
                  <span className="text-muted-foreground/60">–</span>
                )}
              </td>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}

function deltaText(item: ReactionItem["m30"] | ReactionItem["day"]) {
  if (!item) return null;
  const up = item.delta > 0;
  const down = item.delta < 0;
  const arrow = up ? "▲" : down ? "▼" : "–";
  const abs = Math.abs(item.delta);
  const body = item.unit === "bp" ? `${abs.toFixed(1)}bp` : item.unit === "원" ? `${abs.toFixed(2)}원` : `${abs.toFixed(2)}%`;
  return (
    <span className={`tabular-nums ${up ? "text-up" : down ? "text-down" : "text-muted-foreground"}`}>
      {arrow}
      {body}
      {item.pct !== undefined ? <span className="ml-1 text-[10.5px] text-muted-foreground">({Math.abs(item.pct).toFixed(2)}%)</span> : null}
    </span>
  );
}

function Reaction({ e }: { e: MacroEvent }) {
  if (!e.reaction) return null;
  return (
    <div className="mt-3 rounded-xl bg-muted/50 px-3 py-2.5">
      <p className="text-[11px] font-medium text-muted-foreground">시장 반응</p>
      <div className="overflow-x-auto">
      <table className="mt-1 w-full text-[0.8125rem]">
        <thead>
          <tr className="text-left text-[10.5px] text-muted-foreground">
            <th className="py-1 pr-2 font-normal" />
            <th className="py-1 pr-2 text-right font-normal">발표 후 30분</th>
            <th className="py-1 text-right font-normal">당일</th>
          </tr>
        </thead>
        <tbody>
          {e.reaction.items.map((r) => (
            <tr key={r.key} className="border-t border-border/60">
              <td className="py-1.5 pr-2">{r.label}</td>
              <td className="py-1.5 pr-2 text-right">
                {deltaText(r.m30) ?? <span className="text-muted-foreground/60">–</span>}
                {r.m30 && !r.m30.complete ? <span className="ml-1 text-[10.5px] text-muted-foreground">({r.m30.elapsedMin}분 경과)</span> : null}
              </td>
              <td className="py-1.5 text-right">{deltaText(r.day) ?? <span className="text-muted-foreground/60">–</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <p className="mt-1.5 text-[10.5px] leading-4 text-muted-foreground">{e.reaction.basis}. 금리는 bp(0.01%p) 변화, 값이 없는 칸은 해당 출처에서 받지 못한 것입니다.</p>
    </div>
  );
}

function EventCard({ e, now, open }: { e: MacroEvent; now: number; open?: boolean }) {
  const first = e.metrics.find((m) => m.consensus !== null);
  return (
    <details open={open} className="group rounded-2xl border border-border bg-card px-4 py-3.5 [&_summary::-webkit-details-marker]:hidden">
      <summary className="flex cursor-pointer list-none items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold leading-snug">
            {e.name}
            {e.importance === "높음" ? <span className="ml-1.5 align-middle text-[10px] font-semibold text-gold">중요</span> : null}
          </p>
          <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
            한국시간 {kstLabel(e.releaseMs)}
            {e.ref ? ` · ${e.ref.replace("-", "년 ")}월분` : ""}
          </p>
          {liveStatus(e, now) === "upcoming" && first ? (
            <p className="mt-1 text-xs text-muted-foreground">
              {first.label} 예상 <span className="font-semibold text-foreground">{fmtMetric(first.consensus, first)}</span>
            </p>
          ) : null}
        </div>
        <span className="shrink-0 pt-0.5">{statusPill(e, now)}</span>
      </summary>
      <MetricTable e={e} now={now} />
      <Reaction e={e} />
      {e.notes.length ? (
        <ul className="mt-2 space-y-1">
          {e.notes.map((n) => (
            <li key={n} className="text-[11px] leading-4 text-muted-foreground">
              · {n}
            </li>
          ))}
        </ul>
      ) : null}
    </details>
  );
}

/** /future 의 '미국 주요 지표' 구역 */
export function MacroBoard({ initial, serverMs, insights = null }: { initial: MacroData | null; serverMs: number; insights?: InsightsData | null }) {
  const { data, now } = useMacro(initial, serverMs);
  const picks = useMemo(() => (data ? pickNextAndLast(data.events, now) : { next: null, last: null }), [data, now]);
  if (!data) {
    return (
      <section id="macro" className="scroll-mt-24">
        <SectionTitle>미국 주요 지표 · 한국시간</SectionTitle>
        <RatesStrip initial={insights} serverMs={serverMs} />
        <p className="mt-3 rounded-2xl border border-border bg-card px-4 py-4 text-sm leading-6 text-muted-foreground">
          발표 일정 자료를 아직 만들지 못했어요. 서버가 켜진 뒤 몇 분 안에 자동으로 만들어져요.
        </p>
      </section>
    );
  }
  const upcoming = data.events.filter((e) => e.releaseMs > now).sort((a, b) => a.releaseMs - b.releaseMs);
  const recent = data.events.filter((e) => e.releaseMs <= now).sort((a, b) => b.releaseMs - a.releaseMs).slice(0, 4);
  const next = picks.next;
  return (
    <section id="macro" className="scroll-mt-24">
      <SectionTitle hint={`갱신 ${data.generatedAt.slice(5, 16).replace("T", " ")}`}>미국 주요 지표 · 한국시간</SectionTitle>
      <RatesStrip initial={insights} serverMs={serverMs} />
      {next ? (
        <div className="mt-3 rounded-2xl border border-gold/40 bg-gold/10 px-4 py-4">
          <p className="text-xs text-gold">다음 발표</p>
          <p className="mt-1 font-serif text-lg font-bold leading-snug">{next.name}</p>
          <p className="mt-0.5 text-sm tabular-nums text-muted-foreground">한국시간 {kstLabel(next.releaseMs)}</p>
          <p className="mt-2 font-mono text-3xl font-semibold tabular-nums tracking-tight text-gold" aria-live="off">
            {formatCountdown(next.releaseMs - now)}
          </p>
        </div>
      ) : (
        <p className="rounded-2xl border border-border bg-card px-4 py-4 text-sm text-muted-foreground">예정된 발표가 없어요.</p>
      )}

      {upcoming.length ? (
        <div className="mt-3 space-y-2.5">
          {upcoming.slice(0, 6).map((e, i) => (
            <EventCard key={e.id} e={e} now={now} open={i === 0} />
          ))}
        </div>
      ) : null}

      {recent.length ? (
        <>
          <h3 className="mb-2 mt-6 text-sm font-semibold text-muted-foreground">최근 발표 결과</h3>
          <div className="space-y-2.5">
            {recent.map((e, i) => (
              <EventCard key={e.id} e={e} now={now} open={i === 0} />
            ))}
          </div>
        </>
      ) : null}

      <div className="mt-4 rounded-xl border border-border/70 px-3.5 py-3 text-[11px] leading-5 text-muted-foreground">
        <p className="font-medium text-foreground/80">데이터 출처와 한계</p>
        <p>· 일정: {data.sources.schedule}</p>
        <p>· 예상(컨센서스): {data.sources.consensus}. 이번 주 밖의 발표는 예상치가 비어 있어요(만들어 내지 않아요).</p>
        <p>· 실제치: {data.sources.actual}</p>
        <p>· 시장 반응: {data.sources.reaction}</p>
        {data.notes.length ? <p>· {data.notes.join(" ")}</p> : null}
        <p>· 서프라이즈 = 실제 − 예상. 예상이 없으면 계산하지 않아요. 투자 권유가 아닙니다.</p>
      </div>
    </section>
  );
}

/** /now 상단의 얇은 요약 띠 */
export function MacroStrip({ initial, serverMs }: { initial: MacroData | null; serverMs: number }) {
  const { data, now } = useMacro(initial, serverMs);
  if (!data) return null;
  const { next, last } = pickNextAndLast(data.events, now);
  if (!next && !last) return null;
  const lastMetric = last?.metrics.find((m) => m.actual !== null);
  return (
    <Link href="/future#macro" className="mt-3 block rounded-2xl border border-border bg-card px-3.5 py-2.5 active:bg-muted/60" aria-label="미국 주요 지표 발표 자세히 보기">
      {next ? (
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-[0.8125rem] font-semibold">
              <span className="mr-1.5 text-[10.5px] font-medium text-gold">다음</span>
              {" "}
              {next.name}
            </p>
            <p className="text-[11px] tabular-nums text-muted-foreground">한국시간 {kstLabel(next.releaseMs)}</p>
          </div>
          <span className="shrink-0 font-mono text-sm font-semibold tabular-nums text-gold">{formatCountdown(next.releaseMs - now)}</span>
        </div>
      ) : null}
      {last && now - last.releaseMs < 36 * 3600_000 ? (
        <p className={`${next ? "mt-1.5 border-t border-border/60 pt-1.5" : ""} text-[11px] leading-4 text-muted-foreground`}>
          <span className="mr-1.5 font-medium text-gold">직전</span>
          {" "}
          {last.name}
          {lastMetric ? (
            <>
              {" "}
              {lastMetric.label} <span className="font-semibold text-foreground">{fmtMetric(lastMetric.actual, lastMetric)}</span>
              {lastMetric.verdict ? ` (예상 대비 ${lastMetric.verdict})` : lastMetric.consensus === null ? " (예상치 없음)" : ""}
            </>
          ) : (
            <> · {liveStatus(last, now) === "released_no_actual" ? "실제치 확인 불가" : "실제치 집계 중"}</>
          )}
        </p>
      ) : null}
    </Link>
  );
}
