import type { Metadata } from "next";
import Link from "next/link";
import { BellRing, ChevronRight, Settings } from "lucide-react";
import { AllocationBar } from "@/components/me/allocation";
import { AutoRefresh } from "@/components/me/auto-refresh";
import { LogoutButton } from "@/components/me/logout-button";
import { PageHead } from "@/components/me/page-head";
import { InstallButton } from "@/components/install-button";
import { RichLine } from "@/components/rich-line";
import { latestBrief } from "@/lib/briefs";
import { annotateFxProvisional, briefFxProvisional } from "@/lib/fx-brief";
import { fmtKrw, fmtPct, fmtPrice, fmtSignedKrw, tone } from "@/lib/format";
import { loadHoldings, loadWatchlist } from "@/lib/portfolio/compute";
import { seoulToday } from "@/lib/paths";
import { SignalAccuracyCard } from "@/components/me/signal-accuracy";
import { getAccuracy } from "@/lib/signals/store";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "내 투자", robots: { index: false, follow: false } };

const BRIEF_IDS = ["KS11", "KQ11", "005930", "000660", "KRW", "GSPC"];

function kstClock() {
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "long",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
}

export default async function MeHome() {
  const [brief, { rows, summary }, watch, accuracy] = await Promise.all([latestBrief(), loadHoldings(), loadWatchlist(), getAccuracy()]);
  const alerts = watch.filter((w) => w.hit);
  const quotes = brief ? BRIEF_IDS.map((id) => brief.data.quotes.find((q) => q.id === id)).filter((q) => q !== undefined) : [];
  const today = seoulToday();
  const fxPending = brief ? briefFxProvisional(brief.data.fx, brief.date) : false;

  return (
    <>
      <AutoRefresh />
      <PageHead
        eyebrow={`${kstClock()} 기준`}
        title="내 투자"
        action={
          <Link href="/me/settings" aria-label="알림 설정" className="inline-flex size-10 items-center justify-center rounded-full border border-border text-muted-foreground">
            <Settings className="size-[18px]" />
          </Link>
        }
      />

      <nav aria-label="츄르 바로가기" className="mb-4 grid grid-cols-3 gap-2">
        {[
          { href: "/past", label: "과거", sub: "마감 분석" },
          { href: "/now", label: "현재", sub: "모니터링·전략" },
          { href: "/future", label: "미래", sub: "이벤트·확률" },
        ].map((f) => (
          <Link key={f.href} href={f.href} className="rounded-2xl border border-gold/40 bg-gold/10 px-3 py-3 text-center active:bg-gold/20">
            <span className="block text-lg font-bold text-gold">{f.label}</span>
            <span className="block text-[11px] text-muted-foreground">{f.sub}</span>
          </Link>
        ))}
      </nav>

      <section className="rounded-2xl border border-border bg-card px-4 py-5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium text-muted-foreground">내 포트폴리오</h2>
          <Link href="/me/holdings" className="flex items-center text-xs text-gold">
            자세히 <ChevronRight className="size-3.5" />
          </Link>
        </div>
        {rows.length === 0 ? (
          <div className="py-5 text-center">
            <p className="text-sm leading-6 text-muted-foreground">
              보유 종목을 넣으면 평가금액과 손익이 여기에 나와요.
            </p>
            <Link
              href="/me/holdings"
              className="mt-4 inline-flex h-11 items-center rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground"
            >
              보유 종목 추가하기
            </Link>
          </div>
        ) : (
          <>
            <p className="mt-2 text-3xl font-semibold tabular-nums tracking-tight">{fmtKrw(summary.totalValueKrw)}</p>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm tabular-nums">
              <span className={tone(summary.dayKrw)}>
                오늘 {fmtSignedKrw(summary.dayKrw)} ({fmtPct(summary.dayPct)})
              </span>
              <span className={tone(summary.totalPnlKrw)}>
                총 {fmtSignedKrw(summary.totalPnlKrw)} ({fmtPct(summary.totalPnlPct)})
              </span>
            </div>
            <div className="mt-4">
              <AllocationBar slices={rows.map((r) => ({ label: r.name, weight: r.weight }))} />
            </div>
            <ul className="mt-4 divide-y divide-border/70 text-sm">
              {rows.slice(0, 3).map((r) => (
                <li key={r.id} className="flex items-center justify-between py-2.5">
                  <span className="min-w-0 truncate">{r.name}</span>
                  <span className={`shrink-0 tabular-nums ${tone(r.pnlPct)}`}>{fmtPct(r.pnlPct)}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="mt-4 rounded-2xl border border-border bg-card px-4 py-5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
            <BellRing className="size-4" /> 관심 종목 알림
          </h2>
          <Link href="/me/watchlist" className="flex items-center text-xs text-gold">
            전체 <ChevronRight className="size-3.5" />
          </Link>
        </div>
        {alerts.length > 0 ? (
          <ul className="mt-3 space-y-2">
            {alerts.map((w) => (
              <li key={w.id} className="rounded-xl border border-gold/60 bg-gold/10 px-3 py-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate font-medium">{w.name}</span>
                  <span className="shrink-0 tabular-nums">{w.quote ? fmtPrice(w.quote.price, w.currency) : "-"}</span>
                </div>
                <p className="mt-1 text-xs text-gold">
                  {w.hit === "buy"
                    ? `목표 매수가 ${fmtPrice(w.targetBuy ?? 0, w.currency)} 이하예요`
                    : `목표 매도가 ${fmtPrice(w.targetSell ?? 0, w.currency)} 이상이에요`}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            {watch.length === 0
              ? "관심 종목에 목표가를 적어 두면, 닿았을 때 여기에 떠요."
              : `관심 ${watch.length}종목 중 목표가에 닿은 종목은 아직 없어요.`}
          </p>
        )}
      </section>

      <SignalAccuracyCard acc={accuracy} />

      <section className="mt-4 rounded-2xl border border-border bg-card px-4 py-5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium text-muted-foreground">
            오늘의 시황{brief ? ` · ${brief.date.slice(5).replace("-", ".")}` : ""}
          </h2>
          <Link href="/past" className="flex items-center text-xs text-gold">
            전체 보기 <ChevronRight className="size-3.5" />
          </Link>
        </div>
        {brief ? (
          <>
            <p className="mt-2 text-base font-semibold leading-snug">{brief.title}</p>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {quotes.map((q) => (
                <div key={q.id} className="rounded-xl bg-muted/60 px-2.5 py-2">
                  <p className="truncate text-[11px] text-muted-foreground">{q.name}{fxPending && q.id === "KRW" ? " · 잠정" : ""}</p>
                  <p className="mt-0.5 text-sm font-semibold tabular-nums">{q.closeText}</p>
                  <p className={`text-xs tabular-nums ${tone(q.changePct)}`}>{q.changePctText}</p>
                </div>
              ))}
            </div>
            {brief.data.summaryMarkdown?.length ? (
              <ul className="mt-3 space-y-2.5 text-[0.9375rem] leading-6">
                {brief.data.summaryMarkdown.map((line, i) => (
                  <li key={i} className="relative pl-4 before:absolute before:left-0.5 before:top-[0.6em] before:size-1.5 before:rounded-full before:bg-gold">
                    <RichLine text={fxPending ? annotateFxProvisional(line) : line} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 line-clamp-3 text-sm leading-6 text-muted-foreground">{brief.data.excerpt}</p>
            )}
            {brief.date !== today ? (
              <p className="mt-2 text-[11px] text-muted-foreground">가장 최근 마감 기준이에요. 새 브리핑은 거래일 16:30에 만들어져요.</p>
            ) : null}
          </>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">아직 브리핑이 없어요.</p>
        )}
      </section>

      <div className="mt-4">
        <InstallButton />
      </div>

      <section className="mt-6 flex flex-wrap items-center gap-2">
        <Link href="/me/watchlist" className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-sm text-muted-foreground">
          관심 종목
        </Link>
        <Link href="/me/journal" className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-sm text-muted-foreground">
          매매 기록
        </Link>
        <Link href="/me/settings" className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-sm text-muted-foreground">
          알림 설정
        </Link>
        <Link href="/" className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-sm text-muted-foreground">
          공개 사이트
        </Link>
        <Link href="/admin" className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-sm text-muted-foreground">
          블로그 관리
        </Link>
        <LogoutButton />
      </section>
      <p className="mt-5 text-[11px] leading-4 text-muted-foreground">
        시세는 한국 종목은 네이버 금융(KRX), 그 외는 Yahoo Finance 기준이며 몇 분 지연·캐시될 수 있어요. 투자 판단과 결과는 본인에게 있어요.
      </p>
    </>
  );
}
