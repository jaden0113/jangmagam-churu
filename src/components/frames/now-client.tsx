"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { BellRing, RefreshCw } from "lucide-react";
import type { Alert, Card, NowPayload, Tile } from "@/lib/market/now";
import { RULES } from "@/lib/market/strategy";
import { fmtNum, fmtPrice, fmtSignedMoney } from "@/lib/format";
import { Disclaimer, Move, Pill, SectionTitle } from "./ui";
import { Spark } from "./spark";
import { publishUsdKrw, useUsdKrw } from "@/lib/fx-store";
import { signed } from "./insight-ui";

const REFRESH_SECONDS = 90;

function tileValue(t: Tile) {
  if (t.group === "fx") return `${fmtNum(t.price, 2)}원`;
  return fmtNum(t.price, 2);
}

function ago(iso: string | null, now: number) {
  if (!iso) return "-";
  const min = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  if (min < 1) return "방금";
  if (min < 60) return `${min}분 전`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours}시간 전`;
  return `${Math.floor(hours / 24)}일 전`;
}

function sessionTone(state: string, open: boolean) {
  if (open) return "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400";
  if (state === "after_close" || state === "after_single" || state === "premarket") return "bg-amber-500/15 text-amber-700 dark:text-amber-400";
  return "bg-muted text-muted-foreground";
}

export function NowClient({ initial }: { initial: NowPayload }) {
  const [data, setData] = useState<NowPayload>(initial);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [clock, setClock] = useState(() => new Date(initial.asOf).getTime());
  const busyRef = useRef(false);

  const load = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const response = await fetch("/api/now", { cache: "no-store" });
      const body = (await response.json()) as NowPayload | { ok: false };
      if (response.ok && body.ok) {
        setData(body);
        setFailed(false);
        try {
          localStorage.setItem("magam.alerts", String(body.alertCount));
          window.dispatchEvent(new Event("magam-alerts"));
        } catch {
          // 저장소가 막힌 환경은 무시
        }
      } else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      busyRef.current = false;
      setBusy(false);
      setClock(Date.now());
    }
  }, []);

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") void load();
    };
    try {
      localStorage.setItem("magam.alerts", String(initial.alertCount));
      window.dispatchEvent(new Event("magam-alerts"));
    } catch {
      // ignore
    }
    const timer = setInterval(tick, REFRESH_SECONDS * 1000);
    const clockTimer = setInterval(() => setClock(Date.now()), 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      clearInterval(clockTimer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [load, initial.alertCount]);

  // 원/달러 타일은 하나은행 현재 고시를 공용 저장소에 올리고, 화면의 다른 원/달러(삼각 환율·매크로 표)가 더 늦은 고시면 그 값을 쓴다.
  const sharedKrw = useUsdKrw();
  useEffect(() => {
    const fx = data.tiles.find((t) => t.symbol === "KRW=X");
    if (fx?.fxNotice && fx.quoteAt) publishUsdKrw({ price: fx.price, change: fx.change, pct: fx.changePct, d5: fx.d5, at: fx.quoteAt, src: "tile" });
  }, [data.tiles]);
  const tiles = data.tiles.map((t) => {
    if (t.symbol !== "KRW=X" || !t.fxNotice || !t.quoteAt || !sharedKrw?.at) return t;
    if (new Date(sharedKrw.at).getTime() <= new Date(t.quoteAt).getTime()) return t;
    return { ...t, price: sharedKrw.price, change: sharedKrw.change, changePct: sharedKrw.pct ?? t.changePct, d5: sharedKrw.d5, quoteAt: sharedKrw.at };
  });
  const { sessions } = data;
  const high = data.alerts.filter((a) => a.level === "high");

  return (
    <div>
      <section aria-label="장 상태" className="mt-4 rounded-2xl border border-border bg-card px-4 py-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            {data.asOfKst} (KST) 기준 · {ago(data.asOf, clock)} 갱신
            {failed ? <span className="ml-1 text-down">· 갱신 실패, 이전 값</span> : null}
          </p>
          <button
            type="button"
            onClick={() => void load()}
            aria-label="지금 새로고침"
            className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground active:bg-muted"
          >
            <RefreshCw className={`size-4 ${busy ? "animate-spin" : ""}`} />
          </button>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {[sessions.kr, sessions.us].map((s) => (
            <div key={s.market} className="rounded-xl bg-muted/60 px-3 py-2.5">
              <p className="text-[11px] text-muted-foreground">{s.market === "KR" ? "한국 시장" : "미국 시장"}</p>
              <p className={`mt-1 inline-block rounded-full px-2.5 py-0.5 text-sm font-bold ${sessionTone(s.state, s.open)}`}>
                {s.open ? "● " : ""}
                {s.label}
              </p>
              <p className="mt-1 text-[11px] leading-4 text-muted-foreground">{s.detail}</p>
            </div>
          ))}
        </div>
        {data.holidayHint ? <p className="mt-2 text-xs leading-5 text-gold">{data.holidayHint}</p> : null}
        <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
          시세는 한국 종목은 네이버 금융(KRX 체결), 그 외는 Yahoo Finance 기준(몇 분 지연 가능), {REFRESH_SECONDS}초마다 자동 갱신. 휴장일은 KRX·NYSE 달력으로 표시합니다.
        </p>
      </section>

      <AlertsBlock alerts={data.alerts} highCount={high.length} personal={data.personal} />

      <SectionTitle hint={`${tiles.length}개`}>지수 · 환율</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        {tiles.map((t) => (
          <div key={t.symbol} className="rounded-2xl border border-border bg-card px-3.5 py-3">
            <p className="truncate text-[0.8125rem] font-medium text-muted-foreground">{t.name}</p>
            <p className="mt-1 text-lg font-bold tabular-nums tracking-tight">{tileValue(t)}</p>
            <p className="text-[0.9375rem]">
              <Move pct={t.changePct} />
              <span className="ml-1.5 text-xs text-muted-foreground tabular-nums">{t.change > 0 ? "+" : ""}{fmtNum(t.change, t.group === "fx" ? 2 : 2)}</span>
            </p>
            {t.group === "fx" && t.d5 !== null ? (
              <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                5일 <span className={`font-semibold ${t.d5 > 0 ? "text-up" : t.d5 < 0 ? "text-down" : ""}`}>{signed(t.d5)}%</span>
              </p>
            ) : null}
            <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">
              {t.trend}
              {t.rsi !== null ? ` · RSI ${t.rsi.toFixed(0)}` : ""}
              {t.stale ? " · 지연" : ""}
            </p>
          </div>
        ))}
      </div>

      <SectionTitle hint={`${data.cards.length}종목`}>오늘의 매매 전략</SectionTitle>
      <Disclaimer text="아래 전략은 이동평균·RSI·볼린저·피벗·ATR 규칙을 기계적으로 적용한 결과입니다. 뉴스·실적·수급은 반영하지 않습니다." compact />
      {!data.personal ? (
        <p className="mt-2 rounded-xl border border-border bg-card px-3.5 py-3 text-sm leading-6 text-muted-foreground">
          삼성전자·SK하이닉스만 보이고 있어요. 내 보유·관심 종목의 평균단가 손익과 목표가 알림은{" "}
          <Link href="/admin/login?next=/now" className="font-semibold text-gold underline-offset-2 hover:underline">
            로그인
          </Link>
          하면 함께 나와요.
        </p>
      ) : null}
      <div className="mt-3 space-y-3">
        {data.cards.map((card) => (
          <StrategyCard key={card.symbol} card={card} />
        ))}
        {data.cards.length === 0 ? <p className="text-sm text-muted-foreground">종목 시세를 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.</p> : null}
      </div>

      <details className="mt-5 rounded-2xl border border-border bg-card">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 text-sm font-semibold">
          전략 규칙 보기 <span className="text-xs font-normal text-muted-foreground">어떻게 계산했나</span>
        </summary>
        <ol className="list-decimal space-y-2 px-4 pb-4 pl-8 pr-4 text-[0.8125rem] leading-6 text-muted-foreground">
          {RULES.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
          <li>알림: 관심 목표가 도달 · 평균단가 -8% 이하 · 전일 대비 ±3% · 전일 고/저가 돌파·이탈(장중) · RSI 70/30 · 거래량 20일 평균 2배 이상</li>
        </ol>
      </details>
      {data.missing.length > 0 ? (
        <p className="mt-3 text-[11px] leading-4 text-muted-foreground">시세를 받지 못한 종목: {data.missing.join(", ")}</p>
      ) : null}
    </div>
  );
}

function AlertsBlock({ alerts, highCount, personal }: { alerts: Alert[]; highCount: number; personal: boolean }) {
  const [all, setAll] = useState(false);
  const shown = all ? alerts : alerts.slice(0, 5);
  return (
    <section aria-label="알림" className="mt-4">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 font-serif text-xl font-bold">
          <BellRing className="size-5 text-gold" aria-hidden /> 알림
          {highCount > 0 ? <span className="rounded-full bg-up px-2 py-0.5 text-xs font-bold text-white">{highCount}</span> : null}
        </h2>
        <span className="text-xs text-muted-foreground">{alerts.length}건</span>
      </div>
      {alerts.length === 0 ? (
        <p className="mt-2 rounded-xl border border-border bg-card px-3.5 py-3 text-sm leading-6 text-muted-foreground">
          지금 기준에 걸린 알림이 없어요.{personal ? "" : " 로그인하면 내 종목 기준 알림도 확인해요."}
        </p>
      ) : (
        <ul className="mt-2 space-y-2">
          {shown.map((a) => (
            <li
              key={a.id}
              className={`rounded-xl border px-3.5 py-2.5 ${a.level === "high" ? "border-up/50 bg-up/10" : "border-border bg-card"}`}
            >
              <div className="flex items-center gap-2">
                <Pill tone={a.level === "high" ? "up" : "muted"}>{a.kind}</Pill>
                <span className="min-w-0 truncate text-[0.9375rem] font-semibold">{a.name}</span>
              </div>
              <p className="mt-1 text-[0.8125rem] leading-5 text-foreground/85">{a.text}</p>
            </li>
          ))}
        </ul>
      )}
      {alerts.length > 5 ? (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 min-h-11 w-full rounded-xl border border-border text-sm text-muted-foreground">
          {all ? "접기" : `알림 ${alerts.length - 5}건 더 보기`}
        </button>
      ) : null}
    </section>
  );
}

const ACTION_TONE = { watch: "muted", buy: "green", sell: "amber", stop: "rose" } as const;

function StrategyCard({ card }: { card: Card }) {
  const { plan, ind } = card;
  const cur = card.currency;
  const money = (v: number | null) => (v === null ? "-" : fmtPrice(v, cur));
  const lines: { value: number; label: string; className: string }[] = [];
  if (plan.entry) lines.push({ value: (plan.entry[0] + plan.entry[1]) / 2, label: "진입", className: "text-gold" });
  if (plan.target !== null) lines.push({ value: plan.target, label: "목표", className: "text-up" });
  if (plan.stop !== null) lines.push({ value: plan.stop, label: "손절", className: "text-down" });
  const cell = (label: string, value: string, tone = "") => (
    <div className="rounded-xl bg-muted/60 px-2.5 py-2">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className={`mt-0.5 text-[0.9375rem] font-bold tabular-nums ${tone}`}>{value}</p>
    </div>
  );
  return (
    <article className="rounded-2xl border border-border bg-card px-4 py-4" aria-label={`${card.name} 전략`}>
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-[1.0625rem] font-bold leading-6">
            {card.name}
            {card.held ? <span className="ml-1.5 align-middle"><Pill tone="gold">보유</Pill></span> : null}
            {card.watch ? <span className="ml-1.5 align-middle"><Pill tone="muted">관심</Pill></span> : null}
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {card.symbol} · {card.live ? "장중" : "마감 기준"}
            {card.stale ? " · 지연" : ""}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-lg font-bold tabular-nums tracking-tight">{fmtPrice(card.price, cur)}</p>
          <p className="text-sm"><Move pct={card.changePct} /></p>
        </div>
      </header>

      <div className="mt-3 flex items-center gap-2.5">
        <Pill tone={ACTION_TONE[plan.action]}>{plan.label}</Pill>
        <span className="text-xs text-muted-foreground">점수 {plan.score > 0 ? "+" : ""}{plan.score}</span>
      </div>
      <p className="mt-2 text-[0.9375rem] font-medium leading-6">{plan.rationale}</p>

      {plan.entry || plan.target !== null || plan.stop !== null ? (
        <div className="mt-3 grid grid-cols-2 gap-2">
          {plan.entry ? cell("진입 구간", `${money(plan.entry[0])} ~ ${money(plan.entry[1])}`, "text-gold") : null}
          {plan.target !== null ? cell("목표가", money(plan.target), "text-up") : null}
          {plan.stop !== null ? cell("손절가", money(plan.stop), "text-down") : null}
          {plan.rr !== null ? cell("손익비", `${plan.rr.toFixed(1)} : 1`, plan.rr >= 1.2 ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground") : null}
        </div>
      ) : null}

      <div className="mt-3 text-muted-foreground">
        <Spark values={card.spark} ma20={card.ma20Spark} lines={lines} up={card.changePct >= 0} />
        <p className="text-[10.5px]">최근 60거래일 종가 · 점선 = 20일선</p>
      </div>

      {card.held ? (
        <div className="mt-3 rounded-xl border border-gold/40 bg-gold/5 px-3 py-2.5 text-sm">
          <p className="text-xs text-muted-foreground">내 평균단가 {fmtPrice(card.held.avgPrice, cur)} · {fmtNum(card.held.qty, card.held.qty % 1 ? 2 : 0)}주</p>
          <p className="mt-0.5 font-semibold tabular-nums">
            <Move pct={card.held.pnlPct} /> <span className={card.held.pnl >= 0 ? "text-up" : "text-down"}>({fmtSignedMoney(card.held.pnl, cur)})</span>
          </p>
        </div>
      ) : null}
      {card.watch && (card.watch.targetBuy !== null || card.watch.targetSell !== null) ? (
        <div className={`mt-2 rounded-xl border px-3 py-2.5 text-sm ${card.watch.hit ? "border-up/50 bg-up/10" : "border-border"}`}>
          <p className="text-xs text-muted-foreground">
            목표 매수 {card.watch.targetBuy !== null ? fmtPrice(card.watch.targetBuy, cur) : "-"} · 목표 매도 {card.watch.targetSell !== null ? fmtPrice(card.watch.targetSell, cur) : "-"}
          </p>
          <p className="mt-0.5 font-semibold">
            {card.watch.hit === "buy" ? "● 매수 목표 도달" : card.watch.hit === "sell" ? "● 매도 목표 도달" : "목표 가격대 미도달"}
          </p>
        </div>
      ) : null}

      {card.vol ? (
        <p className="mt-3 text-xs leading-5 text-muted-foreground">
          변동성 기준 1일 확률: 상승 {card.vol.up1.toFixed(0)}% · {card.vol.th1}% 이상 오름 {card.vol.above1.toFixed(0)}% · {card.vol.th1}% 이상 내림 {card.vol.below1.toFixed(0)}%
          <span className="block">
            (최근 {fmtNum(card.vol.n)}거래일 {card.vol.periodEnd.slice(5).replace("-", "/")}까지 EWMA 일변동성 {card.vol.sigmaDailyPct}%, 모의 2만 회 · 과거 통계 기반 추정)
          </span>
        </p>
      ) : null}

      <details className="mt-3 rounded-xl border border-border">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-3 text-[0.8125rem] font-semibold">
          지표 자세히 <span className="text-xs font-normal text-muted-foreground">이평·RSI·볼린저·피벗</span>
        </summary>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 px-3 pb-3 text-[0.8125rem]">
          <Ind label="5일선" value={money(ind.ma5)} />
          <Ind label="20일선" value={money(ind.ma20)} />
          <Ind label="60일선" value={money(ind.ma60)} />
          <Ind label="RSI(14)" value={ind.rsi14 !== null ? ind.rsi14.toFixed(1) : "-"} />
          <Ind label="볼린저 상단" value={money(ind.bbUpper)} />
          <Ind label="볼린저 하단" value={money(ind.bbLower)} />
          <Ind label="%B" value={ind.pctB !== null ? ind.pctB.toFixed(2) : "-"} />
          <Ind label="ATR(14)" value={money(ind.atr14)} />
          <Ind label="직전 거래일 고가" value={money(ind.prevHigh)} />
          <Ind label="직전 거래일 저가" value={money(ind.prevLow)} />
          <Ind label="저항 R1 / R2" value={`${money(ind.r1)} / ${money(ind.r2)}`} wide />
          <Ind label="피벗" value={money(ind.pivot)} />
          <Ind label="지지 S1 / S2" value={`${money(ind.s1)} / ${money(ind.s2)}`} wide />
          <Ind label={card.live ? "거래량(장중 누적)/20일 평균" : "거래량/20일 평균"} value={ind.volRatio !== null ? `${ind.volRatio.toFixed(1)}배` : "-"} wide />
        </dl>
        <ul className="space-y-1 border-t border-border px-3 py-2.5 text-xs leading-5 text-muted-foreground">
          {plan.signals.map((s) => (
            <li key={s.text}>
              {s.score > 0 ? "＋" : "－"}
              {Math.abs(s.score)} · {s.text}
            </li>
          ))}
          {plan.signals.length === 0 ? <li>점수에 반영된 신호 없음</li> : null}
        </ul>
      </details>
    </article>
  );
}

function Ind({ label, value, wide = false }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-2 border-b border-border/60 py-1 ${wide ? "col-span-2" : ""}`}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
