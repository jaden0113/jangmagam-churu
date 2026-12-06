"use client";

import { logoutAction } from "@/app/actions";

export function LogoutButton() {
  return (
    <form
      action={logoutAction}
      onSubmit={() => {
        // 이 폰에 저장된 내 투자 화면을 지웁니다.
        navigator.serviceWorker?.controller?.postMessage("clear-private");
      }}
    >
      <button type="submit" className="h-11 rounded-xl border border-border px-4 text-sm text-muted-foreground">
        로그아웃
      </button>
    </form>
  );
}
