"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { BottomNav } from "@/components/me/bottom-nav";

/**
 * 앱 뼈대: 화면 전체(fixed inset-0)를 세로로 나눠 [스크롤 영역] + [하단 탭바]로 둔다.
 * 문서(document) 자체는 스크롤되지 않으므로 모바일 Chrome 주소창이 나타났다 사라지며
 * 화면 높이가 바뀌어도 하단바가 흔들리거나 따라 올라오지 않는다(탭바는 레이아웃 흐름의 맨 아래 칸).
 * 스크롤은 #app-scroll 안에서만 일어난다.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // 탭을 옮기면 항상 맨 위에서 시작
    ref.current?.scrollTo({ top: 0 });
  }, [pathname]);
  return (
    <div className="fixed inset-0 flex flex-col bg-background" style={{ paddingTop: "env(safe-area-inset-top)" }} data-app-shell>
      <div
        id="app-scroll"
        ref={ref}
        className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain [-webkit-overflow-scrolling:touch]"
        style={{ scrollPaddingBottom: "calc(4.25rem + env(safe-area-inset-bottom))" }}
      >
        <main
          className="mx-auto w-full max-w-xl px-4"
          style={{ paddingBottom: "calc(4.25rem + env(safe-area-inset-bottom))" }}
        >
          {children}
        </main>
      </div>
      <BottomNav />
    </div>
  );
}
