"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NavPending } from "@/components/nav-pending";

const FRAMES = [
  { href: "/past", label: "과거", sub: "마감 분석" },
  { href: "/now", label: "현재", sub: "모니터링·전략" },
  { href: "/future", label: "미래", sub: "이벤트·확률" },
] as const;

/** 위쪽 고정 3시점 전환. 선택한 시점은 금색으로 강조. */
export function FrameTabs() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="시점 선택"
      className="sticky top-0 z-30 -mx-4 border-b border-border bg-background px-4 pb-2.5 pt-2.5"
    >
      <ul className="grid grid-cols-3 gap-1.5 rounded-2xl bg-muted p-1">
        {FRAMES.map((frame) => {
          const active = pathname === frame.href || pathname.startsWith(`${frame.href}/`);
          return (
            <li key={frame.href}>
              <Link
                href={frame.href}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-12 flex-col items-center justify-center rounded-xl px-1 text-center transition-colors ${
                  active ? "bg-card text-foreground shadow-sm ring-1 ring-gold/60" : "text-muted-foreground"
                }`}
              >
                <span className={`inline-flex items-center gap-1 text-[1.0625rem] leading-5 ${active ? "font-bold text-gold" : "font-semibold"}`}>
                  {frame.label}
                  <NavPending />
                </span>
                <span className="text-[10.5px] leading-4">{frame.sub}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
