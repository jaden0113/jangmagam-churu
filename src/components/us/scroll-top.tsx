"use client";

import { ArrowUp } from "lucide-react";

/** 맨 위로: 앱 스크롤 영역(#app-scroll)을 처음으로 올린다. 떠 있는 버튼은 숫자를 가릴 수 있어 목록 맨 아래에 둔다. */
export function ScrollTopButton() {
  return (
    <div className="mt-4 flex justify-center">
      <button
        type="button"
        onClick={() => document.getElementById("app-scroll")?.scrollTo({ top: 0, behavior: "smooth" })}
        className="inline-flex h-11 items-center gap-1.5 rounded-full border border-border bg-card px-4 text-sm text-muted-foreground active:bg-muted"
      >
        <ArrowUp className="size-4" aria-hidden />
        맨 위로
      </button>
    </div>
  );
}
