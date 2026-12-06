"use client";

import type { ReactNode } from "react";
import { lowChip, lowText, mmdd, type BokBlock, type FxLeg, type InsightsData, type IntradayRow } from "@/lib/insights/format";
import { Pill } from "./ui";
import { Fold, Unavailable, nw, signed, tone } from "./insight-ui";

const won = (v: number) => v.toLocaleString("ko-KR", { maximumFractionDigits: 0 });
const ymd = (iso: string) => iso.replaceAll("-", ".");
const ym = (iso: string) => `${iso.slice(0, 4)}.${iso.slice(5, 7)}`;
const pctCell = (v: number | null | undefined, d = 2) => (v === null || v === undefined ? <span className="text-muted-foreground/50">–</span> : <span className={`font-semibold ${tone(v)}`}>{signed(v, d)}%</span>);

const hanaStamp = (l: FxLeg) => (l.final ? `${mmdd(l.asOf)} 확정` : `${mmdd(l.asOf)} 고시${l.noticeAt ? ` ${l.noticeAt}` : ""} · 잠정`);

// ───── 1) 삼각 환율 ─────
export function FxTrianglePanel({ d }: { d: InsightsData }) {
  const fx = d.fxCross;
  if (!fx) return null;
  const j = fx.jpykrw;
  const k = fx.usdkrw;
  const u = fx.usdjpy;
  const low = j?.low;
  const chip = lowChip(low);
  type Row = { label: string; unit: string; now: ReactNode; d1: ReactNode; d5: ReactNode; asOf: string; muted?: boolean };
  const row = (label: string, unit: string, l: FxLeg | null, stamp: (x: FxLeg) => string, digits: number): Row =>
    l
      ? { label, unit, now: l.value.toLocaleString("ko-KR", { minimumFractionDigits: digits, maximumFractionDigits: digits }), d1: pctCell(l.d1), d5: pctCell(l.d5), asOf: stamp(l) }
      : { label, unit, now: "확인 불가", d1: "–", d5: "–", asOf: "–", muted: true };
  const rows = [row("원/100엔", "원", j, hanaStamp, 2), row("원/달러", "원", k, hanaStamp, 2), row("달러/엔", "엔", u, (x) => `${mmdd(x.asOf)} 종가`, 2)];
  return (
    <Fold
      title="삼각 환율 · 원/엔 · 원/달러 · 달러/엔"
      value={[
        j ? nw(<>원/엔 {j.value.toFixed(2)} <span className={`text-[0.8125rem] ${tone(j.d1 ?? 0)}`}>{j.d1 !== null ? `${signed(j.d1)}%` : ""}</span></>, "j") : nw("원/엔 –", "j"),
        k ? nw(<span className="text-[0.8125rem]">원/달러 {k.value.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}</span>, "k") : null,
        u ? nw(<span className="text-[0.8125rem]">달러/엔 {u.value.toFixed(2)}</span>, "u") : null,
      ]}
      chip={chip ? <Pill tone="gold">{chip}</Pill> : undefined}
      accent={Boolean(chip)}
    >
      <table className="w-full text-xs">
        <thead>
          <tr className="text-muted-foreground">
            <th className="py-1 text-left font-medium">환율</th>
            <th className="py-1 text-right font-medium">현재</th>
            <th className="py-1 pl-2 text-right font-medium">1일</th>
            <th className="py-1 pl-2 text-right font-medium">5일</th>
            <th className="py-1 pl-2 text-right font-medium">기준</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {rows.map((r) => (
            <tr key={r.label} className={`border-t border-border/60 ${r.muted ? "text-muted-foreground/50" : ""}`}>
              <td className="whitespace-nowrap py-1.5">{r.label}</td>
              <td className="py-1.5 text-right">{r.now}</td>
              <td className="py-1.5 pl-2 text-right">{r.d1}</td>
              <td className="py-1.5 pl-2 text-right">{r.d5}</td>
              <td className="py-1.5 pl-2 text-right text-[10.5px] leading-4 text-muted-foreground">{r.asOf}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {j ? (
        <div className="rounded-xl bg-muted/50 px-3 py-2.5">
          <p className="font-semibold">원/100엔 {j.value.toFixed(2)}원{lowText(low) ? <> · <span className="text-gold">{lowText(low)}</span></> : null}</p>
          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
            {low && !low.lowestInData && low.since ? `직전에 이보다 낮았던 날: ${ymd(low.since)} ${low.sinceClose?.toFixed(2)}원. ` : ""}
            {!j.final ? "고시가 이어지는 중인 잠정값이라 다음 영업일 행이 생기면 확정돼요. " : ""}
            {j.finalLow ? `직전 확정 ${mmdd(j.finalLow.asOf)} ${j.finalLow.value.toFixed(2)}원${lowText(j.finalLow.low) ? ` — ${lowText(j.finalLow.low)}` : ""}. ` : ""}
            비교 범위는 하나은행 일별 고시 {j.historyFrom ? ym(j.historyFrom) : ""} 이후 {j.historyDays?.toLocaleString("ko-KR")}영업일이에요. 그 이전 자료는 없어 &lsquo;역대&rsquo;라고 하지 않아요.
          </p>
        </div>
      ) : (
        <Unavailable>원/엔(하나은행 고시)을 받지 못했습니다.</Unavailable>
      )}
      {u ? (
        <p className="text-xs leading-5 text-foreground/85">
          달러/엔 {mmdd(u.asOf)} 시가 {u.open?.toFixed(2) ?? "–"} · 고가 {u.high?.toFixed(2) ?? "–"} · 저가 {u.low?.toFixed(2) ?? "–"} · 종가 {u.value.toFixed(2)}
          {u.change === 0 ? " (전일과 같은 종가)" : ""}.
        </p>
      ) : null}
      {fx.implied ? (
        <p className="text-xs leading-5 text-muted-foreground">
          고시 재정 달러/엔 {fx.implied.usdjpy.toFixed(2)} = 원/달러 ÷ 원/100엔 × 100 ({mmdd(fx.implied.asOf)} {fx.implied.noticeAt ?? ""} 같은 회차).{" "}
          {fx.implied.gapVsMarket !== null ? `시장 종가와 차이 ${signed(fx.implied.gapVsMarket)}엔.` : "시장 종가(달러/엔)와 날짜가 달라 직접 비교하지 않아요."}
        </p>
      ) : null}
      <p className="text-[10.5px] leading-4 text-muted-foreground">
        원/엔·원/달러는 네이버 금융의 하나은행 고시(영업일 기준, 원/엔은 100엔당 직접 고시값), 달러/엔은 네이버 금융의 레피니티브 일별 종가(한국 날짜)예요. 달러/엔은 하루가 지난 확정 종가만 써요. 원/엔 급변 알림은 내 자산 › 알림 설정에서 켤 수 있어요.
      </p>
    </Fold>
  );
}

// ───── 2) 반도체 되돌림(수급 카드 안) ─────
const fromHigh = (r: IntradayRow) => (r.fromHighPct !== undefined && r.fromHighPct !== null ? r.fromHighPct : r.high ? (r.close / r.high - 1) * 100 : null);

export function SemisRetrace({ d, code, date }: { d: InsightsData; code: string; date: string }) {
  const item = d.intraday?.items?.[code];
  if (!item) return null;
  // 확정된 일봉만: 장중(partial) 행은 뺀다. 수급과 같은 날짜가 있으면 그 날을 쓴다.
  const done = item.recent.filter((r) => !(item.partial && r.date === item.latest.date));
  const r = done.find((x) => x.date === date) ?? done[done.length - 1];
  if (!r) return null;
  const fh = fromHigh(r);
  const last5 = done.slice(-5);
  return (
    <div className="mt-2 border-t border-border/60 pt-2">
      <p className="flex items-baseline justify-between gap-2 text-[11px] text-muted-foreground">
        <span className="font-semibold text-foreground/80">장중 되돌림 · {mmdd(r.date)} 확정 일봉</span>
        {r.flag ? <Pill tone="gold">{r.flag === "rebound" ? "저점 반등" : r.flag === "profit_taking" ? "차익실현" : "상승분 반납"}</Pill> : null}
      </p>
      <div className="mt-1 grid grid-cols-3 gap-1.5 text-center tabular-nums">
        {(
          [
            ["시가", r.open, r.open ? ((r.open / r.prevClose - 1) * 100) : null],
            ["고가", r.high, r.highPct],
            ["종가", r.close, r.closePct],
          ] as const
        ).map(([k, v, p]) => (
          <div key={k} className="rounded-lg bg-card px-1.5 py-1">
            <p className="text-[10.5px] text-muted-foreground">{k}</p>
            <p className="text-[0.8125rem] font-semibold">{v ? won(v) : "–"}</p>
            <p className={`text-[10.5px] ${tone(p ?? 0)}`}>{p !== null && p !== undefined ? `${signed(p)}%` : ""}</p>
          </div>
        ))}
      </div>
      <p className="mt-1.5 text-xs leading-5">
        고점 대비 되돌림 <span className={`font-bold ${fh !== null && fh < 0 ? "text-down" : "text-muted-foreground"}`}>{fh !== null ? `${signed(fh)}%` : "–"}</span>
        <span className="text-muted-foreground"> (고가 {won(r.high)} → 종가 {won(r.close)}, {r.giveBackPp.toFixed(2)}%p 반납)</span>
      </p>
      {last5.length > 1 ? (
        <p className="mt-0.5 flex flex-wrap gap-x-2 text-[10.5px] text-muted-foreground tabular-nums">
          <span>최근 고점 대비:</span>
          {last5.map((x) => {
            const v = fromHigh(x);
            return (
              <span key={x.date} className="whitespace-nowrap">
                {mmdd(x.date)} {v !== null ? signed(v, 1) : "–"}%
              </span>
            );
          })}
        </p>
      ) : null}
    </div>
  );
}

// ───── 3) S&P 200일선 주간 + 반도체 동조화 ─────
export function WeeklyPanel({ d }: { d: InsightsData }) {
  const w = d.weekly;
  if (!w) return null;
  const sp = w.sp200.available ? w.sp200 : null;
  const se = w.semis.available ? w.semis : null;
  const last = sp?.rows[sp.rows.length - 1];
  const lastDone = sp ? [...sp.rows].reverse().find((r) => r.done) : undefined;
  const maxGap = Math.max(1, ...(sp?.rows ?? []).map((r) => Math.abs(r.gapPct)));
  const codes = se ? Object.keys(se.stats) : [];
  return (
    <Fold
      title="S&P 500 200일선 · 주간 · 반도체 동조화"
      value={
        last
          ? [
              nw(<>200일선 대비 <span className={tone(last.gapPct)}>{signed(last.gapPct)}%</span></>, "g"),
              nw(<span className="text-[0.8125rem] text-muted-foreground">{mmdd(last.week)} {last.done ? "주 마감" : "주 진행 중"}</span>, "w"),
            ]
          : "자료 없음"
      }
      chip={lastDone ? <Pill tone={lastDone.gapPct >= 0 ? "muted" : "amber"}>{lastDone.gapPct >= 0 ? "주봉 200일선 위" : "주봉 200일선 아래"}</Pill> : undefined}
    >
      {sp ? (
        <>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-muted-foreground">
                <th className="py-1 text-left font-medium">주(마지막 거래일)</th>
                <th className="py-1 text-right font-medium">종가</th>
                <th className="py-1 text-right font-medium">200일선</th>
                <th className="w-[34%] py-1 text-right font-medium">괴리</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {sp.rows.slice(-8).map((r) => (
                <tr key={r.week} className={`border-t border-border/60 ${r.done ? "" : "text-muted-foreground"}`}>
                  <td className="py-1.5">
                    {mmdd(r.week)}
                    {r.done ? "" : <span className="ml-1 text-[10px]">진행 중</span>}
                  </td>
                  <td className="py-1.5 text-right">{r.close.toLocaleString("en-US", { maximumFractionDigits: 0 })}</td>
                  <td className="py-1.5 text-right text-muted-foreground">{r.ma200.toLocaleString("en-US", { maximumFractionDigits: 0 })}</td>
                  <td className="py-1.5 text-right">
                    <span className="inline-flex items-center justify-end gap-1.5">
                      <span className="relative hidden h-1.5 w-10 rounded-full bg-muted min-[380px]:inline-block" aria-hidden>
                        <span className="absolute inset-y-0 left-1/2 w-px bg-muted-foreground/50" />
                        <span className={`absolute inset-y-0 rounded-full ${r.gapPct >= 0 ? "bg-up/70" : "bg-down/70"}`} style={r.gapPct >= 0 ? { left: "50%", width: `${(Math.abs(r.gapPct) / maxGap) * 50}%` } : { right: "50%", width: `${(Math.abs(r.gapPct) / maxGap) * 50}%` }} />
                      </span>
                      <span className={`font-semibold ${tone(r.gapPct)}`}>{signed(r.gapPct)}%</span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[10.5px] leading-4 text-muted-foreground">
            각 주의 마지막 거래일 종가와 그날의 200일 이동평균(일봉 200개)이에요. 미국 마감된 일봉만 쓰고, 이번 주는 금요일 마감 전까지 &lsquo;진행 중&rsquo;이에요. 마감된 최근 {sp.doneWeeks}주 중 {sp.aboveWeeks}주가 200일선 위.
          </p>
        </>
      ) : (
        <Unavailable>{(w.sp200 as { reason: string }).reason}</Unavailable>
      )}
      {se ? (
        <div className="rounded-xl bg-muted/50 px-3 py-2.5">
          <p className="font-semibold">반도체 주간 동조화 · SOX vs {codes.map((c) => se.stats[c].name).join("·")}</p>
          <table className="mt-1 w-full text-xs">
            <thead>
              <tr className="text-muted-foreground">
                <th className="py-1 text-left font-medium">주</th>
                <th className="py-1 text-right font-medium">SOX</th>
                {codes.map((c) => (
                  <th key={c} className="py-1 text-right font-medium">
                    {se.stats[c].name.replace("SK", "")}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {se.rows.slice(-6).map((r) => (
                <tr key={r.week} className={`border-t border-border/60 ${r.done ? "" : "text-muted-foreground"}`}>
                  <td className="py-1">
                    {mmdd(r.week)}
                    {r.done ? "" : <span className="ml-1 text-[10px]">진행 중</span>}
                  </td>
                  <td className="py-1 text-right">{pctCell(r.sox as number | null, 1)}</td>
                  {codes.map((c) => (
                    <td key={c} className="py-1 text-right">
                      {pctCell(r[c] as number | null, 1)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1.5 text-xs leading-5 text-foreground/85">
            {codes
              .map((c) => {
                const s = se.stats[c];
                return `${s.name} 상관 ${s.corr !== null ? signed(s.corr) : "–"} · 같은 방향 ${s.sameDirectionPct ?? "–"}%`;
              })
              .join(" / ")}{" "}
            <span className="text-muted-foreground">(마감된 {se.stats[codes[0]]?.samples ?? 0}주 기준)</span>
          </p>
          <p className="mt-0.5 text-[10.5px] leading-4 text-muted-foreground">{se.basis} 한국은 장중 잠정 일봉을 빼고 확정 종가만 써요.</p>
        </div>
      ) : (
        <Unavailable>{(w.semis as { reason: string }).reason}</Unavailable>
      )}
    </Fold>
  );
}

// ───── 4) 한국은행 월간 거시(/future) ─────
const per = (t: string) => (t.includes("Q") ? `${t.slice(0, 4)}년 ${t.slice(-1)}분기` : `${t.slice(0, 4)}.${t.slice(4, 6)}`);

function Triple({ label, forecast, actual, actualSub }: { label: string; forecast: number | null | undefined; actual: number | null | undefined; actualSub: string }) {
  return (
    <div className="rounded-xl bg-muted/50 px-3 py-2.5">
      <p className="text-[11px] font-semibold text-muted-foreground">{label}</p>
      <div className="mt-1 grid grid-cols-3 gap-1.5 text-center">
        <div>
          <p className="text-[10.5px] text-muted-foreground">한은 전망</p>
          <p className="text-base font-bold tabular-nums">{forecast !== null && forecast !== undefined ? `${forecast.toFixed(1)}%` : "–"}</p>
        </div>
        <div>
          <p className="text-[10.5px] text-muted-foreground">실제</p>
          <p className="text-base font-bold tabular-nums">{actual !== null && actual !== undefined ? `${actual.toFixed(2)}%` : "–"}</p>
          <p className="text-[10px] leading-3 text-muted-foreground">{actualSub}</p>
        </div>
        <div>
          <p className="text-[10.5px] text-muted-foreground">시장 예상</p>
          <p className="text-sm font-semibold text-muted-foreground/60">자료 없음</p>
        </div>
      </div>
    </div>
  );
}

export function BokCard({ bok }: { bok: BokBlock | undefined | null }) {
  if (!bok) return null;
  const f = bok.forecast;
  const cpi = bok.cpi;
  const gdp = bok.gdp;
  const semi = bok.semis;
  const latestCpi = cpi?.recent[cpi.recent.length - 1];
  const maxYoy = Math.max(1, ...(semi?.rows ?? []).flatMap((r) => [Math.abs(r.volumeYoy), Math.abs(r.priceYoy)]));
  return (
    <section id="bok" className="mt-4 scroll-mt-24 rounded-2xl border border-border bg-card px-3.5 py-3" aria-label="한국은행 월간 거시">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[0.9375rem] font-semibold">한국은행 월간 거시</h2>
          <p className="text-[11px] leading-4 text-muted-foreground">
            전망 vs 실제 vs 시장 예상 · 반도체 수출 물량 vs 가격{bok.fetchedAt ? ` · ${bok.fetchedAt.slice(5, 10).replace("-", "/")} 받음` : ""}
            {bok.stale ? " · 최신 갱신 실패(이전 값)" : ""}
          </p>
        </div>
        {bok.rate ? (
          <span className="shrink-0 text-right">
            <span className="block text-[10.5px] text-muted-foreground">기준금리</span>
            <span className="text-base font-bold tabular-nums">{bok.rate.value.toFixed(2)}%</span>
          </span>
        ) : null}
      </div>
      {!bok.available ? <div className="mt-2"><Unavailable>ECOS 자료를 받지 못했습니다{bok.errors?.length ? ` (${bok.errors.join(", ")})` : ""}.</Unavailable></div> : null}
      <div className="mt-2.5 space-y-2">
        {cpi ? (
          <Triple
            label={`소비자물가 상승률 · ${cpi.forecastYear}년`}
            forecast={cpi.forecast}
            actual={cpi.ytd?.avg}
            actualSub={cpi.ytd ? `1~${Number(cpi.ytd.through.slice(4))}월 평균` : ""}
          />
        ) : null}
        {latestCpi ? (
          <p className="px-1 text-xs leading-5 text-foreground/85">
            최근 {per(latestCpi.period)} 전년동월비 <b className="tabular-nums">{latestCpi.yoy.toFixed(2)}%</b> · 이전 {cpi!.recent.slice(-4, -1).map((r) => `${Number(r.period.slice(4))}월 ${r.yoy.toFixed(1)}%`).join(" · ")}
          </p>
        ) : null}
        {gdp ? (
          <Triple label={`실질 GDP 성장률 · ${gdp.forecastYear}년`} forecast={gdp.forecast} actual={gdp.ytd?.avg} actualSub={gdp.ytd ? `1~${gdp.ytd.through.slice(-1)}분기 전년동기비 평균` : ""} />
        ) : null}
        {bok.rate ? (
          <p className="px-1 text-xs leading-5 text-foreground/85">
            기준금리 {bok.rate.value.toFixed(2)}% ({per(bok.rate.period)} 기준){bok.rate.lastChange && bok.rate.prev !== null ? ` · ${per(bok.rate.lastChange)} ${bok.rate.prev.toFixed(2)}% → ${bok.rate.value.toFixed(2)}% ${bok.rate.value > bok.rate.prev ? "인상" : "인하"}` : ""}
          </p>
        ) : null}
        {semi && semi.rows.length ? (
          <div className="rounded-xl bg-muted/50 px-3 py-2.5">
            <p className="text-[11px] font-semibold text-muted-foreground">반도체 수출 · 물량 vs 가격(달러) 전년동월비</p>
            <div className="mt-1.5 space-y-1.5">
              {semi.rows.map((r) => (
                <div key={r.period} className="grid grid-cols-[3.25rem_1fr] items-center gap-2 text-[11px] tabular-nums">
                  <span className="text-muted-foreground">{per(r.period)}</span>
                  <div className="space-y-0.5">
                    {(
                      [
                        ["물량", r.volumeYoy, "bg-foreground/45"],
                        ["가격", r.priceYoy, "bg-gold/70"],
                      ] as const
                    ).map(([k, v, c]) => (
                      <div key={k} className="grid grid-cols-[2rem_1fr_3.6rem] items-center gap-1.5">
                        <span className="text-muted-foreground">{k}</span>
                        <span className="relative h-1.5 rounded-full bg-muted">
                          <span className={`absolute inset-y-0 left-0 rounded-full ${c}`} style={{ width: `${Math.min(100, (Math.max(0, v) / maxYoy) * 100)}%` }} />
                        </span>
                        <span className={`text-right font-semibold ${tone(v)}`}>{signed(v, 1)}%</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            {semi.read ? <p className="mt-1.5 text-xs leading-5 text-foreground/85">{semi.read}</p> : null}
          </div>
        ) : null}
      </div>
      <p className="mt-2 text-[10.5px] leading-4 text-muted-foreground">
        자료: 한국은행 ECOS({bok.keyType ?? "공개 예시 키"}) — 소비자물가 총지수(901Y009)로 전년동월비 계산, 실질 GDP 전년동기비(200Y102), 반도체 수출물량지수(403Y002)·수출물가지수 달러기준(402Y014), 기준금리(722Y001). 전망은{" "}
        <a href={f.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
          한은 {f.title}
        </a>
        ({f.published}) 숫자예요. 연간 전망과 연중 평균의 비교는 참고용이에요. {bok.consensus.reason}
      </p>
    </section>
  );
}
