import { AppShell } from "@/components/app-shell";
import { FrameTabs } from "@/components/frames/frame-tabs";

export const dynamic = "force-dynamic";

/** 과거 · 현재 · 미래 3시점. 시장 정보는 공개, 내 종목 정보는 로그인했을 때만 나옵니다. */
export default function FramesLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppShell>
      <FrameTabs />
      {children}
    </AppShell>
  );
}
