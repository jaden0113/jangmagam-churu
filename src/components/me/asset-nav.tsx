"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** 내 자산 안의 화면 전환. 하단 탭이 3개(홈·츄르·내 자산)로 줄어도 보유·관심·매매·신호·알림 설정에 항상 닿게 한다. */
export const ASSET_LINKS = [
  { href: "/me/holdings", label: "보유 종목" },
  { href: "/me/watchlist", label: "관심 종목" },
  { href: "/me/journal", label: "매매 기록" },
  { href: "/me/signals", label: "신호 적중률" },
  { href: "/me/settings", label: "알림 설정" },
] as const;

export function AssetNav() {
  const pathname = usePathname();
  if (!ASSET_LINKS.some((l) => pathname === l.href || pathname.startsWith(`${l.href}/`))) return null;
  return (
    <nav aria-label="내 자산 메뉴" className="-mx-4 mb-4 flex flex-wrap gap-1.5 px-4">
      {ASSET_LINKS.map((link) => {
        const active = pathname === link.href || pathname.startsWith(`${link.href}/`);
        return (
          <Link
            key={link.href}
            href={link.href}
            aria-current={active ? "page" : undefined}
            className={`inline-flex min-h-10 items-center rounded-full border px-3.5 text-[0.8125rem] ${
              active ? "border-gold bg-gold/15 font-semibold text-gold" : "border-border text-muted-foreground"
            }`}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
