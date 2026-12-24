"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ChartColumnIncreasing, Home, Wallet } from "lucide-react";
import { ChurIcon } from "./chur-icon";
import { NavPending } from "@/components/nav-pending";

// 하단 탭은 4개(홈 / 츄르 / 미국장 / 내 자산). 츄르 안에서 과거·현재·미래는 위쪽 세그먼트 탭(FrameTabs)으로 오간다.
// 츄르는 /now(현재)가 기본이며, 세 시점 화면과 /chur(바로가기)에서 활성으로 보인다.
// 내 자산에는 보유·관심·매매 기록·알림 설정·신호 정확도가 모두 들어 있다(AssetNav 로 오간다).
export const TABS = [
  { href: "/me", label: "홈", icon: Home, match: ["/me"], exact: true },
  { href: "/now", label: "츄르", icon: ChurIcon, special: true, match: ["/chur", "/past", "/now", "/future", "/brief", "/archive"], badge: true },
  { href: "/us", label: "미국장", icon: ChartColumnIncreasing, match: ["/us"] },
  { href: "/me/holdings", label: "내 자산", icon: Wallet, match: ["/me/holdings", "/me/watchlist", "/me/journal", "/me/settings", "/me/signals"] },
] as const;

/** 현재 탭 알림 개수(로컬에 저장해 두고, 앱을 열면 한 번 갱신). */
function useAlertCount() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const read = () => {
      try {
        setCount(Number(localStorage.getItem("magam.alerts") || 0) || 0);
      } catch {
        setCount(0);
      }
    };
    read();
    let alive = true;
    const pull = async () => {
      try {
        const response = await fetch("/api/now", { cache: "no-store" });
        const body = (await response.json()) as { ok?: boolean; alertCount?: number };
        if (alive && body.ok && typeof body.alertCount === "number") {
          localStorage.setItem("magam.alerts", String(body.alertCount));
          setCount(body.alertCount);
        }
      } catch {
        // 오프라인이면 저장된 값을 그대로 쓴다
      }
    };
    void pull();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void pull();
    }, 180_000);
    window.addEventListener("magam-alerts", read);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("magam-alerts", read);
    };
  }, []);
  return count;
}

export function BottomNav() {
  const pathname = usePathname();
  const alerts = useAlertCount();
  return (
    <nav
      aria-label="주요 메뉴"
      className="relative z-40 shrink-0 border-t border-border bg-background"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <ul className="mx-auto grid max-w-xl grid-cols-4">
        {TABS.map((tab) => {
          const exact = "exact" in tab && tab.exact;
          const active = tab.match.some((m) => (exact ? pathname === m : pathname === m || pathname.startsWith(`${m}/`)));
          const Icon = tab.icon;
          const badge = "badge" in tab && tab.badge && alerts > 0;
          const special = "special" in tab && tab.special;
          return (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={`flex h-[4.25rem] flex-col items-center justify-center gap-0.5 text-[11px] transition-colors ${
                  active ? "text-gold" : "text-muted-foreground"
                }`}
              >
                {special ? (
                  <span
                    className={`relative flex size-11 items-center justify-center rounded-full ring-1 transition-colors ${
                      active
                        ? "bg-gradient-to-b from-gold/30 to-gold/10 text-gold ring-gold/60 shadow-[0_0_10px_-2px_var(--gold)]"
                        : "bg-gradient-to-b from-muted to-card text-muted-foreground ring-border"
                    }`}
                  >
                    <Icon className="size-[26px]" aria-hidden />
                    {badge ? <Badge n={alerts} /> : null}
                  </span>
                ) : (
                  <span className="relative">
                    <Icon className="size-6" strokeWidth={active ? 2.4 : 1.8} aria-hidden />
                  </span>
                )}
                <span className={`inline-flex items-center gap-1 ${active ? "font-semibold" : ""}`}>
                  {label(tab.label)}
                  <NavPending />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function Badge({ n }: { n: number }) {
  return (
    <span
      aria-label={`알림 ${n}건`}
      className="absolute -right-1 -top-1 flex min-w-4 items-center justify-center rounded-full bg-up px-1 text-[10px] font-bold leading-4 text-white"
    >
      {n > 9 ? "9+" : n}
    </span>
  );
}

function label(text: string) {
  return text;
}
