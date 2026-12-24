import Link from "next/link";
import { ThemeToggle } from "./theme-toggle";
import { NavPending } from "./nav-pending";

const LINKS = [
  { href: "/me", label: "홈" },
  { href: "/now", label: "츄르" },
  { href: "/us", label: "미국장" },
  { href: "/me/holdings", label: "내 자산" },
  { href: "/archive", label: "지난 마감" },
];

const linkClass = "shrink-0 whitespace-nowrap rounded-md px-2.5 py-2 text-sm text-muted-foreground hover:text-foreground";
const mobileLinkClass = `${linkClass} inline-flex min-h-11 min-w-11 items-center justify-center`;

// 360px 폭에서도 깨지지 않게: 좁은 화면은 '로고 + 테마 토글' 한 줄, 그 아래 메뉴 한 줄(가로 스크롤), 넓은 화면은 한 줄.
export function SiteHeader() {
  return (
    <header className="sticky top-0 z-30 border-b border-border bg-background">
      <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-2 px-4">
        <Link href="/" className="shrink-0 whitespace-nowrap font-serif text-[1.35rem] leading-none tracking-tight">
          장마감 츄르
        </Link>
        <nav aria-label="상단 메뉴" className="hidden min-w-0 items-center gap-1 sm:flex">
          {LINKS.map((link) => (
            <Link key={link.href} href={link.href} className={`${linkClass} inline-flex items-center gap-1`}>
              {link.label}
              <NavPending />
            </Link>
          ))}
          <ThemeToggle />
        </nav>
        <div className="sm:hidden">
          <ThemeToggle />
        </div>
      </div>
      <nav aria-label="상단 메뉴(모바일)" className="mx-auto flex max-w-3xl gap-1 overflow-x-auto px-3 pb-1.5 sm:hidden">
        {LINKS.map((link) => (
          <Link key={link.href} href={link.href} className={`${mobileLinkClass} gap-1`}>
            {link.label}
            <NavPending />
          </Link>
        ))}
      </nav>
    </header>
  );
}
