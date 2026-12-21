import type { Describe, FutureData, FutureEvent, StudyBlock } from "@/lib/market/future-data";
import { fmtNum } from "@/lib/format";
import { Disclaimer, Pill, SectionTitle } from "./ui";
import { ProbPanel } from "./prob-panel";
import { kstLabel, pickNextAndLast, type MacroData } from "@/lib/macro/format";
import { nearestEventLines } from "@/lib/macro/summary";

const KEY_ASSETS = ["KS11", "005930", "000660", "GSPC", "IXIC", "KRW"] as const;
const GROUP_ASSETS = ["KS11", "005930", "000660", "KRW"] as const;
const GROUP_ORDER = ["strong", "hold", "weak"] as const;

function mv(v: number | null | undefined, digits = 2) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "-";
  return (
    <span className={`font-semibold tabular-nums ${v > 0 ? "text-up" : v < 0 ? "text-down" : ""}`}>
      {v > 0 ? "▲" : v < 0 ? "▼" : ""}
      {fmtNum(Math.abs(v), digits)}%
    </span>
  );
}

function nameOf(data: FutureData, id: string) {
  if (id.startsWith("sector:")) return `${id.slice(7)}`;
  return data.universe.find((u) => u.id === id)?.name ?? id;
}

/** 오른 비율의 95% 구간이 50%를 포함하지 않을 때만 '방향성 있음'. */
function edge(s: Describe | null | undefined) {
  if (!s || s.n < 10) return { text: "표본 부족", tone: "muted" as const };
  const [lo, hi] = s.upCi95;
  if (lo > 50) return { text: "상방 우위", tone: "up" as const };
  if (hi < 50) return { text: "하방 우위", tone: "down" as const };
  return { text: "뚜렷하지 않음", tone: "muted" as const };
}

function StatRow({ data, id, stat }: { data: FutureData; id: string; stat: Describe | null | undefined }) {
  const e = edge(stat);
  return (
    <tr className="border-t border-border/70 align-top">
      <td className="py-2 pr-2 font-semibold">{nameOf(data, id)}</td>
      {stat ? (
        <>
          <td className="py-2 pr-2 tabular-nums">
            {stat.upRatio.toFixed(0)}%
            <span className="block text-[10.5px] text-muted-foreground">
              {stat.up}/{stat.n}회
            </span>
          </td>
          <td className="py-2 pr-2 text-right">
            {mv(stat.mean)}
            <span className="block text-[10.5px] text-muted-foreground">중앙 {fmtNum(stat.median, 2)}%</span>
          </td>
          <td className="py-2 text-right">
            <Pill tone={e.tone}>{e.text}</Pill>
            {stat.absVsNormal ? <span className="mt-0.5 block text-[10.5px] text-muted-foreground">평소의 {stat.absVsNormal.toFixed(1)}배 움직임</span> : null}
          </td>
        </>
      ) : (
        <td colSpan={3} className="py-2 text-muted-foreground">데이터 없음</td>
      )}
    </tr>
  );
}

function StatTable({ data, ids, stats }: { data: FutureData; ids: readonly string[]; stats: Record<string, Describe | null> }) {
  return (
    <table className="w-full text-[0.8125rem]">
      <thead>
        <tr className="text-left text-[11px] text-muted-foreground">
          <th className="pb-1 font-normal">대상</th>
          <th className="pb-1 font-normal">오른 비율</th>
          <th className="pb-1 text-right font-normal">평균 수익률</th>
          <th className="pb-1 text-right font-normal">판단</th>
        </tr>
      </thead>
      <tbody>
        {ids.map((id) => (
          <StatRow key={id} data={data} id={id} stat={stats[id]} />
        ))}
      </tbody>
    </table>
  );
}

function EventCard({ data, ev, open }: { data: FutureData; ev: FutureEvent; open: boolean }) {
  const study: StudyBlock | undefined = data.study[ev.type];
  const meta = data.eventTypes[ev.type];
  const recent = data.recent[ev.type];
  const sectors = Object.keys(data.sectors);
  const total = study?.events ?? 0;
  return (
    <details open={open} className="group rounded-2xl border border-border bg-card">
      <summary className="cursor-pointer list-none px-4 py-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[1.0625rem] font-bold leading-6">{ev.name}</p>
            <p className="mt-0.5 text-[0.9375rem] font-semibold text-gold tabular-nums">{ev.kstText} (한국시간)</p>
          </div>
          <Pill tone={ev.importance === "높음" ? "up" : "muted"}>중요도 {ev.importance}</Pill>
        </div>
        <p className="mt-1.5 text-xs leading-5 text-muted-foreground">{ev.reaction}</p>
        <p className="mt-1 text-xs text-gold group-open:hidden">눌러서 과거 반응과 종목별 영향 보기 ▾</p>
      </summary>
      {study ? (
        <div className="space-y-4 border-t border-border px-4 py-4">
          <p className="text-[0.875rem] leading-6">{meta.why}</p>
          {recent ? (
            <p className="rounded-xl bg-muted/60 px-3 py-2.5 text-[0.8125rem] leading-6">
              <strong>직전 발표({recent.date.slice(5).replace("-", "/")}):</strong>{" "}
              {recent.label ?? "직전 대비 방향을 계산하지 못했어요(자료 공백)."}
              {recent.yoy !== null && recent.yoy !== undefined && recent.yoyPrev !== null && recent.yoyPrev !== undefined
                ? ` · 전년 대비 ${recent.yoyPrev}% → ${recent.yoy}%`
                : ""}
            </p>
          ) : null}

          <div>
            <h4 className="text-[0.9375rem] font-bold">
              과거 반응 요약 <span className="text-xs font-normal text-muted-foreground">전체 {total}회 · {study.period?.[0].slice(0, 4)}~{study.period?.[1].slice(0, 4)}</span>
            </h4>
            <div className="mt-2 overflow-x-auto">
              <StatTable data={data} ids={KEY_ASSETS} stats={study.all} />
            </div>
            <details className="mt-2">
              <summary className="min-h-9 cursor-pointer text-[0.8125rem] text-gold">섹터·종목 전체 보기</summary>
              <div className="mt-1 overflow-x-auto">
                <StatTable
                  data={data}
                  ids={[...sectors.map((s) => `sector:${s}`), ...data.universe.map((u) => u.id).filter((id) => !(KEY_ASSETS as readonly string[]).includes(id))]}
                  stats={study.all}
                />
              </div>
            </details>
          </div>

          <div>
            <h4 className="text-[0.9375rem] font-bold">발표 결과에 따라 갈라 보면</h4>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{meta.groupNote}</p>
            <div className="mt-2 space-y-2.5">
              {GROUP_ORDER.filter((k) => study.groups[k] && study.groups[k].events > 0).map((k) => {
                const g = study.groups[k];
                return (
                  <details key={k} className="rounded-xl border border-border">
                    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-3 text-[0.875rem] font-semibold">
                      {g.label}
                      <span className="text-xs font-normal text-muted-foreground">
                        {g.events}회{g.events < 20 ? " · 참고용(n<20)" : ""}
                      </span>
                    </summary>
                    <div className="overflow-x-auto px-3 pb-3">
                      <StatTable data={data} ids={[...GROUP_ASSETS, ...sectors.map((s) => `sector:${s}`)]} stats={g.stats} />
                    </div>
                  </details>
                );
              })}
            </div>
          </div>

          <div>
            <h4 className="text-[0.9375rem] font-bold">섹터별 영향 해석</h4>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              &lsquo;경제 논리&rsquo;는 일반적인 전달 경로(가설)이고, 숫자는 위 과거 통계입니다. 둘이 어긋나면 숫자를 우선하세요.
            </p>
            <ul className="mt-2 space-y-2.5">
              {[...sectors, "원/달러 환율"].map((sector) => {
                const sc = data.scenarios[sector];
                const id = sector === "원/달러 환율" ? "KRW" : `sector:${sector}`;
                const strong = study.groups.strong?.stats[id];
                const weak = study.groups.weak?.stats[id];
                const hold = study.groups.hold?.stats[id];
                if (!sc) return null;
                return (
                  <li key={sector} className="rounded-xl border border-border px-3 py-2.5">
                    <p className="text-[0.9375rem] font-bold">{sector}</p>
                    {(
                      [
                        ["strong", meta.strongLabel, strong],
                        ["weak", meta.weakLabel, weak],
                        ...(ev.type === "FOMC" ? ([["hold", "금리 동결 결정", hold]] as const) : []),
                      ] as const
                    ).map(([key, label, st]) => (
                      <div key={key} className="mt-1.5 text-[0.8125rem] leading-5">
                        <p>
                          <span className="font-semibold">{label}</span> →{" "}
                          {st ? (
                            <>
                              평균 {mv(st.mean)}, 오른 비율 {st.upRatio.toFixed(0)}% <span className="text-muted-foreground">(n={st.n}{st.n < 20 ? ", 참고용" : ""})</span>
                            </>
                          ) : (
                            <span className="text-muted-foreground">통계 없음</span>
                          )}
                        </p>
                        {key !== "hold" ? <p className="text-xs text-muted-foreground">경제 논리(가설): {sc[key].why}</p> : null}
                      </div>
                    ))}
                  </li>
                );
              })}
            </ul>
          </div>
          <p className="text-[11px] leading-5 text-muted-foreground">
            산출 방법: {data.method.event} {data.method.groups}
          </p>
        </div>
      ) : (
        <p className="border-t border-border px-4 py-4 text-sm text-muted-foreground">이 이벤트의 과거 통계를 만들지 못했어요.</p>
      )}
    </details>
  );
}

function takeaways(data: FutureData, macro: MacroData | null, nowMs: number): string[] {
  const out: string[] = [];
  // 16:30 에 만든 목록이라 이미 지난 발표는 건너뛴다
  const first = data.upcoming.find((e) => Date.parse(e.kst) > nowMs) ?? null;
  const statted = first ? { type: first.type, name: first.name, kstText: first.kstText } : null;
  // 맨 위 카운트다운 보드와 같은 일정(macro.json)에서 지금 기준 가장 가까운 발표를 고른다.
  const next = macro ? pickNextAndLast(macro.events, nowMs).next : null;
  const nearest = next ? { type: next.type, name: next.name, kstText: kstLabel(next.releaseMs) } : null;
  out.push(
    ...nearestEventLines(nearest, statted, (type) => {
      const st = (data.study as Record<string, StudyBlock | undefined>)[type]?.all["KS11"];
      return st ? { n: st.n, upRatio: st.upRatio, mean: st.mean } : null;
    }),
  );
  const kospi = data.volatility.find((v) => v.id === "KS11");
  if (kospi) {
    const ratio = kospi.sigmaDailyPct / kospi.sigmaMedianDailyPct;
    out.push(
      `코스피 요즘 일변동성 **${kospi.sigmaDailyPct}%** (최근 3년 중앙값 ${kospi.sigmaMedianDailyPct}%의 ${ratio.toFixed(1)}배) → 내일 ±${kospi.h1.threshold}% 이상 움직일 확률 **▲${kospi.h1.mc.above.toFixed(0)}% / ▼${kospi.h1.mc.below.toFixed(0)}%**`,
    );
  }
  const f = data.fed;
  if (f.targetRange) {
    const vote = f.lastStatement?.vote;
    out.push(
      `Fed 정책금리 **${f.targetRange.low.toFixed(2)}~${f.targetRange.high.toFixed(2)}%**${f.lastStatement ? `, 직전 회의(${f.lastStatement.date.slice(5).replace("-", "/")})는 ${f.lastStatement.decisionSentence?.includes("maintain") ? "**동결**" : "결정"}${vote ? ` ${vote.replace(" – ", ":")} 표결` : ""}` : ""}${f.nextMeeting ? ` · 다음 결정 **${f.nextMeeting.decisionKST.slice(5, 10).replace("-", "/")} ${f.nextMeeting.decisionKST.slice(11, 16)}**` : ""}`,
    );
  }
  return out;
}

function arrows(piece: string) {
  return piece.split(/([▲▼][\d.,]+%?)/g).map((part, i) =>
    part.startsWith("▲") ? (
      <span key={i} className="text-up">{part}</span>
    ) : part.startsWith("▼") ? (
      <span key={i} className="text-down">{part}</span>
    ) : (
      <span key={i}>{part}</span>
    ),
  );
}

function Bold({ text }: { text: string }) {
  return (
    <>
      {text.split(/\*\*(.+?)\*\*/g).map((piece, i) =>
        i % 2 ? (
          <strong key={i} className="font-bold">
            {arrows(piece)}
          </strong>
        ) : (
          <span key={i}>{piece}</span>
        ),
      )}
    </>
  );
}

function FedBlock({ data }: { data: FutureData }) {
  const f = data.fed;
  const verb = f.lastStatement?.decisionSentence?.match(/decided to (maintain|raise|lower)/)?.[1];
  const verbKo = verb === "maintain" ? "유지(동결)" : verb === "raise" ? "인상" : verb === "lower" ? "인하" : null;
  const mid = f.targetRange ? (f.targetRange.low + f.targetRange.high) / 2 : null;
  const p = f.projections;
  const fedNow = p ? Number(p.medianFedFunds["2026"]) : null;
  return (
    <div className="space-y-3">
      {f.targetRange ? (
        <div className="rounded-2xl border border-border bg-card px-4 py-4">
          <p className="text-xs text-muted-foreground">현재 정책금리(연방기금금리 목표 범위)</p>
          <p className="mt-1 text-3xl font-bold tabular-nums tracking-tight">
            {f.targetRange.low.toFixed(2)}~{f.targetRange.high.toFixed(2)}%
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {f.effectiveRate ? `실효금리 ${f.effectiveRate.value.toFixed(2)}% · ` : ""}FRED {f.targetRange.asOf} 기준
          </p>
          {f.nextMeeting ? (
            <p className="mt-2 text-[0.9375rem] font-semibold">
              다음 FOMC 결정: <span className="text-gold">{f.nextMeeting.decisionKST.slice(5, 10).replace("-", "/")} {f.nextMeeting.decisionKST.slice(11, 16)}(한국시간)</span>
              {f.nextMeeting.withProjections ? " · 경제전망(점도표) 발표 회의" : ""}
            </p>
          ) : null}
        </div>
      ) : null}

      {f.lastStatement ? (
        <div className="rounded-2xl border border-border bg-card px-4 py-4">
          <p className="text-[0.9375rem] font-bold">직전 회의 {f.lastStatement.date.replaceAll("-", ".")}</p>
          <ul className="mt-2 space-y-1.5 text-[0.875rem] leading-6">
            {verbKo ? <li>결정: 목표 범위 <strong>{verbKo}</strong></li> : null}
            {f.lastStatement.vote ? <li>표결: <strong>{f.lastStatement.vote.replace(" – ", " 대 ")}</strong></li> : null}
            {f.lastStatement.dissent ? (
              <li>
                반대 의견(원문): <span className="text-muted-foreground">{f.lastStatement.dissent.replace("Voting against the monetary policy action were ", "").replace("Voting against the monetary policy action was ", "")}</span>
              </li>
            ) : null}
          </ul>
          {f.lastStatement.decisionSentence ? (
            <blockquote className="mt-2 border-l-2 border-gold/60 pl-3 text-xs leading-5 text-muted-foreground">&ldquo;{f.lastStatement.decisionSentence}&rdquo;</blockquote>
          ) : null}
          <a href={f.lastStatement.url} target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs text-gold underline-offset-2 hover:underline">
            출처: federalreserve.gov 성명 원문
          </a>
        </div>
      ) : null}

      {p ? (
        <div className="rounded-2xl border border-border bg-card px-4 py-4">
          <p className="text-[0.9375rem] font-bold">위원 전망 중앙값 <span className="text-xs font-normal text-muted-foreground">({p.meeting.replaceAll("-", ".")} 경제전망)</span></p>
          <div className="overflow-x-auto">
          <table className="mt-2 w-full text-[0.8125rem]">
            <thead>
              <tr className="text-left text-[11px] text-muted-foreground">
                <th className="font-normal" />
                {Object.keys(p.medianFedFunds).map((y) => (
                  <th key={y} className="pb-1 text-right font-normal">{y}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ["정책금리(연말)", p.medianFedFunds],
                  ["PCE 물가", p.medianPceInflation],
                  ["실업률", p.medianUnemployment],
                ] as const
              ).map(([label, row]) => (
                <tr key={label} className="border-t border-border/70">
                  <td className="py-1.5 font-semibold">{label}</td>
                  {Object.keys(p.medianFedFunds).map((y) => (
                    <td key={y} className="py-1.5 text-right tabular-nums">{row[y] ?? "-"}%</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          {fedNow !== null && mid !== null ? (
            <p className="mt-2 text-[0.8125rem] leading-6">
              올해 말 중앙값 <strong>{fedNow.toFixed(1)}%</strong>는 현재 범위 중간(<strong>{mid.toFixed(2)}%</strong>)보다 <strong>{fedNow > mid + 0.1 ? "높아요" : fedNow < mid - 0.1 ? "낮아요" : "비슷해요"}</strong>
              {fedNow > mid + 0.1 ? " — 위원 다수는 추가 인상 쪽 경로를 그리고 있다는 뜻이에요." : fedNow < mid - 0.1 ? " — 인하 쪽 경로예요." : "."}
            </p>
          ) : null}
          <p className="mt-1 text-[11px] leading-4 text-muted-foreground">{p.note}</p>
          <a href={p.url} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-gold underline-offset-2 hover:underline">
            출처: federalreserve.gov 경제전망 표
          </a>
        </div>
      ) : null}

      {f.marketRates ? (
        <div className="rounded-2xl border border-border bg-card px-4 py-4">
          <p className="text-[0.9375rem] font-bold">시장 금리가 보내는 신호 <span className="text-xs font-normal text-muted-foreground">{f.marketRates.asOf} 기준</span></p>
          <p className="mt-1.5 text-[0.875rem] leading-6">
            3개월 국채 <strong>{f.marketRates.bill3m.toFixed(2)}%</strong> vs 실효금리 <strong>{f.marketRates.effectiveRate.toFixed(2)}%</strong> → 차이{" "}
            <strong className={f.marketRates.spreadBp > 0 ? "text-up" : "text-down"}>{f.marketRates.spreadBp > 0 ? "+" : ""}{f.marketRates.spreadBp.toFixed(0)}bp</strong>
            {f.marketRates.tenYear ? <> · 10년물 {f.marketRates.tenYear.toFixed(2)}%</> : null}
          </p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {f.marketRates.spreadBp > 15
              ? "단기 금리가 정책금리보다 높아, 시장이 인하보다 인상 쪽을 일부 반영하고 있다는 간접 신호예요."
              : f.marketRates.spreadBp < -15
                ? "단기 금리가 정책금리보다 낮아, 시장이 인하를 일부 반영하고 있다는 간접 신호예요."
                : "단기 금리와 정책금리가 비슷해 뚜렷한 방향 신호는 약해요."}{" "}
            {f.marketRates.note}
          </p>
        </div>
      ) : null}
    </div>
  );
}

export function FutureView({ data, macro = null, nowMs }: { data: FutureData; macro?: MacroData | null; nowMs: number }) {
  const lines = takeaways(data, macro, nowMs);
  return (
    <div>
      <section aria-label="핵심 요약" className="mt-4 rounded-2xl border border-border bg-card px-4 py-4">
        <h2 className="text-sm font-semibold text-muted-foreground">미래 핵심 요약</h2>
        <ul className="mt-2.5 space-y-2.5 text-[0.9375rem] leading-6">
          {lines.map((line, i) => (
            <li key={i} className="relative pl-4 before:absolute before:left-0.5 before:top-[0.6em] before:size-1.5 before:rounded-full before:bg-gold">
              <Bold text={line} />
            </li>
          ))}
        </ul>
        <p className="mt-2.5 text-[11px] text-muted-foreground">
          {data.generatedAt.slice(0, 16).replace("T", " ")} (KST) 생성 · {data.asOf} 종가까지 반영
        </p>
      </section>
      <div className="mt-3">
        <Disclaimer text={data.disclaimer} />
      </div>

      <SectionTitle hint={`${data.upcoming.length}건`}>다가오는 이벤트</SectionTitle>
      <p className="-mt-1 mb-2.5 text-xs leading-5 text-muted-foreground">
        과거 반응 통계가 있는 발표(고용·CPI·PPI·FOMC)만 모았어요. ISM·JOLTS까지 포함한 카운트다운은 맨 위 &lsquo;미국 주요 지표&rsquo;에 있어요.
      </p>
      <div className="space-y-2.5">
        {data.upcoming.slice(0, 6).map((ev, i) => (
          <EventCard key={ev.id} data={data} ev={ev} open={i === 0} />
        ))}
      </div>
      {data.upcoming.length > 6 ? (
        <details className="mt-2.5">
          <summary className="min-h-11 cursor-pointer text-sm text-gold">이후 일정 {data.upcoming.length - 6}건 더 보기</summary>
          <div className="mt-2 space-y-2.5">
            {data.upcoming.slice(6).map((ev) => (
              <EventCard key={ev.id} data={data} ev={ev} open={false} />
            ))}
          </div>
        </details>
      ) : null}

      <SectionTitle hint="변동성 기반">상·하방 확률</SectionTitle>
      <p className="mb-2.5 text-xs leading-5 text-muted-foreground">
        최근 변동성(EWMA)으로 앞으로 수익률 분포를 모의해 구한 확률이에요. 방향 예측이 아니라 &lsquo;얼마나 흔들릴 수 있나&rsquo;에 가깝고, 이벤트 당일은 평소보다 더 크게 움직일 수 있어요.
      </p>
      <ProbPanel rows={data.volatility} />

      <SectionTitle hint="공식 자료">Fed 맥락</SectionTitle>
      <FedBlock data={data} />

      <SectionTitle>한계와 못 구한 자료</SectionTitle>
      <ul className="space-y-2 text-[0.8125rem] leading-6 text-muted-foreground">
        {data.limits.map((l) => (
          <li key={l} className="relative pl-4 before:absolute before:left-0.5 before:top-[0.7em] before:size-1 before:rounded-full before:bg-muted-foreground">{l}</li>
        ))}
        {data.unavailable.map((u) => (
          <li key={u.item} className="relative pl-4 before:absolute before:left-0.5 before:top-[0.7em] before:size-1 before:rounded-full before:bg-down">
            <strong className="text-foreground/90">{u.item}</strong>: {u.reason}
          </li>
        ))}
      </ul>
      <details className="mt-3 rounded-2xl border border-border bg-card">
        <summary className="flex min-h-12 cursor-pointer list-none items-center px-4 text-sm font-semibold">산출 방법과 출처</summary>
        <div className="space-y-2 px-4 pb-4 text-xs leading-5 text-muted-foreground">
          <p><strong className="text-foreground/90">이벤트 반응.</strong> {data.method.event}</p>
          <p><strong className="text-foreground/90">상·하방 확률.</strong> {data.method.volatility}</p>
          <p><strong className="text-foreground/90">출처.</strong> {data.sources.join(", ")}</p>
        </div>
      </details>
      <div className="mt-4">
        <Disclaimer text={data.disclaimer} compact />
      </div>
    </div>
  );
}
