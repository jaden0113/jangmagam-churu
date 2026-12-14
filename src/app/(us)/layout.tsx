import { AppShell } from "@/components/app-shell";

export const dynamic = "force-dynamic";

/** 미국장(주도섹터) 탭. 시장 정보라 로그인 없이 공개. */
export default function UsLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
