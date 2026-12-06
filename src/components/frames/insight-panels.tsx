"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ageMinutes, fmtEok, fmtShares, mmdd, type InsightsData, type MoveItem } from "@/lib/insights/format";
import { Move, Pill, SectionTitle } from "./ui";
import { Fold, Kv, Unavailable, hhmm, nw, signed, srcShort, tone } from "./insight-ui";
import { FxTrianglePanel, SemisRetrace, WeeklyPanel, fmtKrw } from "./insight-v15";
import { useUsdKrw } from "@/lib/fx-store";

type Payload = { ok: boolean; serverMs: number; data: InsightsData | null };

function useInsights(initial: InsightsData | null, initialServerMs: number) {
  const [data, setData] = useState<InsightsData | null>(initial);
  const [now, setNow] = useState(initialServerMs);
  useEffect(() => {
    let alive = true;
    const pull = async () => {
      try {
        const body = (await (await fetch("/api/insights", { cache: "no-store" })).json()) as Payload;
        if (!alive || !body.ok) return;
        setNow(body.serverMs);
        if (body.data) setData(body.data);
      } catch {
        // 오프라인이면 마지막 값을 유지
      }
    };
    void pull();
    const poll = setInterval(() => {
      if (document.visibilityState === "visible") void pull();
    }, 90_000);
    return () => {
      alive = false;
      clearInterval(poll);
    };
  }, []);
  return { data, now };
}

// ───── 매크로 동행 패널(금리·달러·유가·환율 + 연방기금선물 추정) ─────
function MacroPanel({ d }: { d: InsightsData }) {
  const r = d.rates;
  const u = r.us10y;
  const o = d.oil.available ? d.oil : null;
  const fed = d.fedImplied;
  const above = u?.state === "above";
  const pos = u ? Math.min(100, Math.max(0, ((u.value - 4.5) / 1) * 100)) : 50;
  const move = (m: MoveItem | null | undefined, which: "d1" | "d5") => {
    const v = m?.[which];
    if (!m || v === null || v === undefined) return <span className="text-muted-foreground/50">–</span>;
    return <span className={`font-semibold ${tone(v)}`}>{m.unit === "bp" ? `${signed(v, 1)}bp` : `${signed(v)}%`}</span>;
  };
  type Row = { label: string; now: ReactNode; d1: ReactNode; d5: ReactNode; asOf: string; muted?: boolean };
  const rows: Row[] = [];
  const mv = o?.moves ?? {};
  // 원/달러는 화면의 다른 곳(타일·삼각 환율)과 같은 값: 공용 저장소(고시 시각이 가장 늦은 값)가 있으면 그 값을 쓴다.
  const shared = useUsdKrw();
  const krw = mv.krw && mv.krw.live && shared?.at ? { ...mv.krw, value: shared.price, d1: shared.pct, prev: shared.price - shared.change } : mv.krw;
  const tnxMove = mv.tnx ?? null;
  rows.push(
    u
      ? {
          label: "미국 10년물",
          now: `${u.value.toFixed(3)}%`,
          d1: <span className={`font-semibold ${tone(u.chgBp)}`}>{signed(u.chgBp, 1)}bp</span>,
          d5: u.live ? <span className="text-muted-foreground/50">–</span> : move(tnxMove, "d5"),
          asOf: u.live ? `실시간 ${u.liveAt ?? ""}` : `${mmdd(u.asOf)} 종가`,
        }
      : { label: "미국 10년물", now: "확인 불가", d1: "–", d5: "–", asOf: "–", muted: true },
  );
  rows.push(
    r.us2y
      ? { label: "미국 2년물", now: `${r.us2y.value.toFixed(2)}%`, d1: <span className="text-muted-foreground/50">–</span>, d5: <span className="text-muted-foreground/50">–</span>, asOf: `${mmdd(r.us2y.asOf)} ${srcShort(r.us2y.source)}` }
      : { label: "미국 2년물", now: "확인 불가", d1: "–", d5: "–", asOf: "–", muted: true },
  );
  rows.push(
    r.spread10s2s
      ? { label: "10년−2년", now: `${signed(r.spread10s2s.bp, 0)}bp`, d1: "–", d5: "–", asOf: `${mmdd(r.spread10s2s.asOf)} 같은 날` }
      : { label: "10년−2년", now: "확인 불가", d1: "–", d5: "–", asOf: "같은 날짜 값 없음", muted: true },
  );
  const asset = (key: string, label: string, digits: number) => {
    const m = key === "krw" ? krw : mv[key];
    rows.push(
      m
        ? { label, now: key === "krw" ? fmtKrw(m.value) : m.value.toFixed(digits), d1: move(m, "d1"), d5: move(m, "d5"), asOf: key === "krw" && m.live ? `${mmdd(m.asOf)} 잠정` : m.live ? `${mmdd(m.asOf)} 장중` : `${mmdd(m.asOf)} 종가` }
        : { label, now: "확인 불가", d1: "–", d5: "–", asOf: "–", muted: true },
    );
  };
  asset("wti", "WTI", 2);
  asset("brent", "브렌트", 2);
  asset("krw", "원/달러", 2);
  asset("dxy", "달러지수", 2);
  const brentYahoo = Boolean(mv.brent?.source?.includes("Yahoo"));
  const risk = d.framework.items.find((i) => i.category === "risk");
  return (
    <Fold
      title="매크로 동행 패널 · 금리·달러·유가"
      value={[
        nw(u ? `10년물 ${u.value.toFixed(3)}%` : "10년물 –", "u"),
        mv.wti ? nw(<span className="text-[0.8125rem]">WTI {mv.wti.value.toFixed(1)}</span>, "w") : null,
        krw ? nw(<span className="text-[0.8125rem]">원/달러 {fmtKrw(krw.value)}</span>, "k") : null,
      ]}
      chip={risk ? <Pill tone={risk.key === "risk-off" ? "amber" : risk.key === "risk-on" ? "green" : "muted"}>{risk.key === "risk-off" ? "위험 회피" : risk.key === "risk-on" ? "위험 선호" : "혼조"}</Pill> : u ? <Pill tone={above ? "amber" : "muted"}>{above ? "5% 위" : "5% 아래"}</Pill> : undefined}
      defaultOpen
      accent={Boolean(above)}
    >
      {u ? (
        <div>
          <div className="relative h-2 rounded-full bg-muted" role="img" aria-label={`4.5%에서 5.5% 사이에서 ${u.value.toFixed(2)}% 위치`}>
            <span className="absolute inset-y-0 left-1/2 w-px bg-gold" />
            <span className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-foreground" style={{ left: `${pos}%` }} />
          </div>
          <div className="mt-1 flex justify-between text-[10.5px] text-muted-foreground">
            <span>4.5%</span>
            <span className="text-gold">5.0%선 · {above ? `위 ${signed(u.distanceBp, 1)}bp` : `${Math.abs(u.distanceBp).toFixed(1)}bp 아래`}</span>
            <span>5.5%</span>
          </div>
          <p className="mt-1.5 text-foreground/85">{u.read}</p>
        </div>
      ) : (
        <Unavailable>10년물 시세를 받지 못했습니다.</Unavailable>
      )}
      <table className="w-full text-xs">
        <thead>
          <tr className="text-muted-foreground">
            <th className="py-1 text-left font-medium">자산</th>
            <th className="py-1 text-right font-medium">현재</th>
            <th className="py-1 text-right font-medium">1일</th>
            <th className="py-1 text-right font-medium">5일</th>
            <th className="py-1 text-right font-medium">기준</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {rows.map((row) => (
            <tr key={row.label} className={`border-t border-border/60 ${row.muted ? "text-muted-foreground/50" : ""}`}>
              <td className="py-1.5">{row.label}</td>
              <td className="py-1.5 text-right">{row.now}</td>
              <td className="py-1.5 text-right">{row.d1}</td>
              <td className="py-1.5 text-right">{row.d5}</td>
              <td className="py-1.5 text-right text-[10.5px] text-muted-foreground">{row.asOf}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[10.5px] leading-4 text-muted-foreground">
        &lsquo;기준&rsquo;은 값의 날짜입니다. &lsquo;종가&rsquo; 표시는 마감된 정산·종가라 날짜가 같으면 값이 바뀌지 않아요. 원/달러는 서울 하나은행 고시(네이버 금융)이고 다음 영업일 행이 생기기 전까지는 &lsquo;잠정&rsquo;으로 표시해요(삼각 환율 카드·지수·환율 타일과 같은 값). 10년물은 마감 전에는 &lsquo;실시간 시각&rsquo;으로 보여요.
        {brentYahoo ? " 브렌트는 네이버 시세가 멈춰 있어 야후의 마감된 일봉을 썼어요." : ""} 선물 근월물 기준이라 만기 교체 때 값이 튈 수 있어요.
      </p>
      {r.spread10s2s ? (
        <p className="text-xs leading-5 text-foreground/85">
          10년−2년 {signed(r.spread10s2s.bp, 0)}bp = {r.spread10s2s.ten.toFixed(2)}% − {r.spread10s2s.two.toFixed(2)}% ({r.spread10s2s.label}, 같은 날짜 값끼리). {r.spread10s2s.bp > 0 ? "장기금리가 더 높은 정상 곡선입니다." : "단기금리가 더 높은 역전 곡선입니다."}
          {r.spread10s2s.note ? ` ${r.spread10s2s.note}` : ""}
        </p>
      ) : (
        <Unavailable>10년물과 2년물의 같은 날짜 값을 찾지 못해 스프레드는 계산하지 않았습니다.</Unavailable>
      )}
      {o ? <p className="text-foreground/85">{o.read}</p> : <Unavailable>{d.oil.available ? "" : (d.oil as { reason: string }).reason}</Unavailable>}
      {o?.note ? <p className="text-xs text-muted-foreground">{o.note}</p> : null}
      <div className="rounded-xl bg-muted/50 px-3 py-2.5">
        <p className="flex items-center justify-between gap-2 font-semibold">
          <span>금리 인상 확률 추정</span>
          <Pill tone="muted">{fed.label}</Pill>
        </p>
        {fed.available ? (
          <>
            <p className="mt-1.5 flex flex-wrap gap-x-2 gap-y-0.5">
              {(fed.outcomes ?? []).map((oc) => (
                <span key={oc.bp} className="whitespace-nowrap">
                  {oc.bp === 0 ? "동결" : `${Math.abs(oc.bp)}bp ${oc.bp > 0 ? "인상" : "인하"}`} 약 <span className="font-bold tabular-nums">{oc.pct}%</span>
                </span>
              ))}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              기대 변화 {signed(fed.expectedBp ?? fed.deltaBp ?? 0, 0)}bp · FOMC 이후 내재금리 {fed.impliedAfterPct?.toFixed(2)}% vs 현재 {fed.effr?.toFixed(2)}%
            </p>
            <p className="mt-1 text-[10.5px] leading-4 text-muted-foreground">
              {fed.contracts?.map((c) => `${c.month.slice(5)}월물 ${c.impliedPct.toFixed(2)}%`).join(" · ")} · 계약가는 {fed.contracts?.[0] ? mmdd(fed.contracts[0].asOf) : "–"} 마감 정산 기준(실시간 아님) · {fed.basis}. {fed.note}
            </p>
          </>
        ) : (
          <Unavailable>{fed.reason}</Unavailable>
        )}
        <p className="mt-1 text-[10.5px] leading-4 text-muted-foreground">
          연방기금금리 선물(ZQ) 가격으로 거칠게 계산한 값이며 CME FedWatch 수치가 아닙니다. 원본 확인:{" "}
          <a href={fed.link} target="_blank" rel="noreferrer" className="underline underline-offset-2">
            CME FedWatch
          </a>
        </p>
      </div>
    </Fold>
  );
}
// ───── 수급 ─────
function Bar({ label, v, max }: { label: string; v: number; max: number }) {
  const w = max > 0 ? Math.min(50, (Math.abs(v) / max) * 50) : 0;
  return (
    <div className="grid grid-cols-[2.75rem_1fr_4.5rem] items-center gap-2 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <div className="relative h-2 rounded-full bg-muted">
        <span className="absolute inset-y-0 left-1/2 w-px bg-muted-foreground/50" />
        <span className={`absolute inset-y-0 rounded-full ${v >= 0 ? "bg-up/70" : "bg-down/70"}`} style={v >= 0 ? { left: "50%", width: `${w}%` } : { right: "50%", width: `${w}%` }} />
      </div>
      <span className={`text-right font-semibold tabular-nums ${tone(v)}`}>{fmtEok(v)}</span>
    </div>
  );
}

function FlowsCard({ d }: { d: InsightsData }) {
  const f = d.flows;
  const k = f.market.KOSPI;
  const stocks = Object.entries(f.stocks);
  const max = Math.max(1, ...Object.values(f.market).flatMap((m) => [Math.abs(m.individual), Math.abs(m.foreign), Math.abs(m.institution)]));
  const streakText = (name: string, n: number, side: number) => (n >= 2 ? `${name} ${n}일 연속 ${side > 0 ? "순매수" : "순매도"}` : null);
  const value = k
    ? [
        nw(<>외국인 <span className={tone(k.foreign)}>{fmtEok(k.foreign)}</span></>, "f"),
        nw(<>기관 <span className={tone(k.institution)}>{fmtEok(k.institution)}</span></>, "i"),
      ]
    : stocks.length
      ? "종목별 수급만 확인"
      : "자료 없음";
  const idxLabel = (m: { provisional: boolean; date: string }) => (m.provisional ? `${hhmm(d.generatedAt)} 기준` : `${mmdd(m.date)} 종가`);
  return (
    <Fold
      title={`코스피 외국인·기관 순매수${k ? ` (${mmdd(k.date)}${k.provisional ? " 잠정" : ""})` : ""}`}
      value={value}
      chip={k?.foreignVsIndividualOpposite ? <Pill tone="gold">외국인↔개인 반대</Pill> : <Pill>{k ? "같은 방향" : "종목 기준"}</Pill>}
    >
      {Object.entries(f.market).map(([code, m]) => (
        <div key={code} className="space-y-1.5">
          <p className="text-[11px] font-semibold text-muted-foreground">
            {code === "KOSPI" ? "코스피" : "코스닥"} · 억원{m.provisional ? " · 장중 잠정" : ""}
            {m.indexPct !== null ? <> · 지수 <Move pct={m.indexPct} className="text-[11px]" /> <span className="font-normal">({idxLabel(m)})</span></> : null}
          </p>
          <Bar label="개인" v={m.individual} max={max} />
          <Bar label="외국인" v={m.foreign} max={max} />
          <Bar label="기관" v={m.institution} max={max} />
          <p className="text-[10.5px] text-muted-foreground">
            {[streakText("외국인", m.foreignStreak, m.foreignSide), streakText("기관", m.institutionStreak, m.institutionSide)].filter(Boolean).join(" · ") || "연속 기록 없음"} · 일별 기록 {m.recordedDays}일째
          </p>
        </div>
      ))}
      {!k ? <Unavailable>코스피·코스닥 당일 투자자별 순매수를 받지 못했습니다.</Unavailable> : null}
      {stocks.map(([code, s]) => (
        <div key={code} className="rounded-xl bg-muted/50 px-3 py-2.5">
          <p className="flex items-baseline justify-between font-semibold">
            <span>
              {s.name} <span className="text-[11px] font-normal text-muted-foreground">{mmdd(s.date)} 확정</span>
            </span>
            {s.foreignRatio !== null ? <span className="text-[11px] font-normal text-muted-foreground">외국인 보유 {s.foreignRatio.toFixed(2)}%</span> : null}
          </p>
          <div className="mt-1 space-y-0.5">
            <Kv k="외국인" sub={s.foreign.streak >= 2 ? `${s.foreign.streak}일 연속` : undefined} v={<span className={tone(s.foreign.qty)}>{fmtShares(s.foreign.qty)} · 약 {fmtEok(s.foreign.estEok)}</span>} />
            <Kv k="기관" sub={s.institution.streak >= 2 ? `${s.institution.streak}일 연속` : undefined} v={<span className={tone(s.institution.qty)}>{fmtShares(s.institution.qty)} · 약 {fmtEok(s.institution.estEok)}</span>} />
            <Kv k="개인" v={<span className={tone(s.individual)}>{fmtShares(s.individual)}</span>} />
          </div>
          <SemisRetrace d={d} code={code} date={s.date} />
        </div>
      ))}
      <p className="text-xs text-muted-foreground">종목 금액은 종가 환산 추정입니다. 되돌림은 확정 일봉의 (종가 ÷ 고가 − 1)이에요. 코스피·코스닥은 마감 후(15:40~) 값을 일별로 직접 기록해 쌓습니다. 지수 등락률은 이 카드를 계산한 시각 기준이라, 위 지수 타일(자동 갱신)과 시각이 다를 수 있어요.</p>
    </Fold>
  );
}

export function InsightPanels({ initial, serverMs }: { initial: InsightsData | null; serverMs: number }) {
  const { data, now } = useInsights(initial, serverMs);
  if (!data) {
    return (
      <section id="insights" className="mt-5 scroll-mt-24" aria-label="인사이트">
        <SectionTitle>인사이트</SectionTitle>
        <p className="rounded-xl border border-border bg-card px-3.5 py-3 text-sm leading-6 text-muted-foreground">인사이트를 계산하는 중이에요. 서버 시작 직후에는 1~2분 걸릴 수 있어요.</p>
      </section>
    );
  }
  const age = ageMinutes(data, now);
  const tint = { risk: "border-l-gold", up: "border-l-up/70", down: "border-l-down/70", info: "border-l-border" } as const;
  return (
    <section id="insights" className="mt-5 scroll-mt-24" aria-label="인사이트">
      <SectionTitle hint={`${age <= 0 ? "방금" : `${age}분 전`} 갱신`}>오늘의 인사이트</SectionTitle>
      {data.framework.items.length ? (
        <ol className="mb-2.5 space-y-2">
          {data.framework.items.map((h) => (
            <li key={h.key} className={`rounded-2xl border border-l-[3px] border-border bg-card px-3.5 py-3 ${tint[h.tone]}`}>
              <div className="flex items-start gap-2">
                <span className="mt-0.5 shrink-0 whitespace-nowrap">
                  <Pill tone="muted">{h.label}</Pill>
                </span>
                <span className="min-w-0 text-[0.9375rem] font-semibold leading-snug">{h.title}</span>
              </div>
              <p className="mt-1.5 text-[0.8125rem] leading-6 text-foreground/90">{h.text}</p>
              <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">
                <span className="font-semibold tabular-nums text-foreground/80">{h.number}</span> · 기준 {h.asOf}
              </p>
            </li>
          ))}
        </ol>
      ) : null}
      {data.framework.missing.length ? (
        <p className="mb-2.5 rounded-xl border border-dashed border-border px-3 py-2 text-[11px] leading-5 text-muted-foreground/70">
          만들지 못한 줄: {data.framework.missing.join(" · ")}. 없는 값은 지어내지 않아요.
        </p>
      ) : null}
      <div className="space-y-2">
        <MacroPanel d={data} />
        <FxTrianglePanel d={data} />
        <FlowsCard d={data} />
        <WeeklyPanel d={data} />
      </div>
      {data.errors.length ? <p className="mt-2 text-[10.5px] leading-4 text-muted-foreground">일부 자료를 받지 못했어요: {data.errors.slice(0, 3).join(", ")}</p> : null}
      <p className="mt-2 text-[10.5px] leading-4 text-muted-foreground">
        규칙으로 계산한 해석이며 예측·매매 권유가 아닙니다. 자료: 네이버 금융(KRX·원/달러·원/엔 하나은행 고시·달러/엔 레피니티브·유가·달러지수), 미 재무부 par 수익률, Yahoo Finance(10년물·선물), FRED. 한국 수급은 확정치(전 거래일)와 장중 잠정치를 구분해 표시하며, 받지 못한 자료는 &lsquo;확인 불가&rsquo;로 흐리게 보입니다.
      </p>
    </section>
  );
}

/** /future 의 지표 보드 위에 붙는 2년물·10년물 요약. */
export function RatesStrip({ initial, serverMs }: { initial: InsightsData | null; serverMs: number }) {
  const { data } = useInsights(initial, serverMs);
  const r = data?.rates;
  if (!r?.us10y) return null;
  const u = r.us10y;
  return (
    <div className="mt-3 rounded-2xl border border-border bg-card px-3.5 py-3" aria-label="미국 금리 2년물·10년물">
      <div className="grid grid-cols-3 gap-2 text-center">
        <div>
          <p className="text-[11px] text-muted-foreground">10년물 ({u.live ? `실시간 ${u.liveAt ?? ""}` : `${mmdd(u.asOf)} 종가`})</p>
          <p className="mt-0.5 text-base font-bold tabular-nums">{u.value.toFixed(3)}%</p>
          <p className={`text-[11px] tabular-nums ${tone(u.chgBp)}`}>{signed(u.chgBp, 1)}bp</p>
        </div>
        <div>
          <p className="text-[11px] text-muted-foreground">2년물 {r.us2y ? `(${mmdd(r.us2y.asOf)})` : ""}</p>
          <p className="mt-0.5 text-base font-bold tabular-nums">{r.us2y ? `${r.us2y.value.toFixed(2)}%` : "확인 불가"}</p>
          <p className="text-[11px] text-muted-foreground">{r.us2y ? srcShort(r.us2y.source) : "같은 날짜 값 없음"}</p>
        </div>
        <div>
          <p className="text-[11px] text-muted-foreground">10Y−2Y {r.spread10s2s ? `(${mmdd(r.spread10s2s.asOf)})` : ""}</p>
          <p className="mt-0.5 text-base font-bold tabular-nums">{r.spread10s2s ? `${signed(r.spread10s2s.bp, 0)}bp` : "–"}</p>
          <p className="text-[11px] text-muted-foreground">{u.state === "above" ? `5% 위 ${signed(u.distanceBp, 1)}bp` : `5%까지 ${Math.abs(u.distanceBp).toFixed(1)}bp`}</p>
        </div>
      </div>
      {r.spread10s2s ? (
        <p className="mt-2 border-t border-border/60 pt-2 text-[11px] leading-4 text-muted-foreground">
          10Y−2Y는 {r.spread10s2s.label}의 같은 날짜 값끼리 계산({r.spread10s2s.ten.toFixed(2)}% − {r.spread10s2s.two.toFixed(2)}%).{r.spread10s2s.note ? ` ${r.spread10s2s.note}` : ""}
        </p>
      ) : null}
      <p className="mt-2 border-t border-border/60 pt-2 text-[11px] leading-4 text-muted-foreground">
        {data?.fedImplied.available
          ? `금리 인상 확률 추정(선물 기반 · FedWatch 아님): ${(data.fedImplied.outcomes ?? []).map((oc) => `${oc.bp === 0 ? "동결" : `${Math.abs(oc.bp)}bp ${oc.bp > 0 ? "인상" : "인하"}`} 약 ${oc.pct}%`).join(" · ")} (기대 변화 ${signed(data.fedImplied.expectedBp ?? data.fedImplied.deltaBp ?? 0, 0)}bp, 계약가 ${data.fedImplied.contracts?.[0] ? mmdd(data.fedImplied.contracts[0].asOf) : "–"} 마감 정산 기준).`
          : "금리 인상 확률(선물 기반 추정): 확인 불가."}{" "}
        {r.policyProxy ? `3개월물−정책금리 ${signed(r.policyProxy.gapBp, 0)}bp.` : ""}
        {" "}
        <a href={data?.fedImplied.link} target="_blank" rel="noreferrer" className="underline underline-offset-2">CME FedWatch 원본</a>
      </p>
    </div>
  );
}
