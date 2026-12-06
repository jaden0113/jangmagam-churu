"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

type InstallEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export function InstallButton() {
  const [event, setEvent] = useState<InstallEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  // 이미 앱으로 열려 있으면(독립 실행 모드) 설치 안내를 숨긴다. 서버 렌더에서는 숨김(true)으로 시작.
  const standaloneMode = useSyncExternalStore(
    (notify) => {
      const mq = window.matchMedia("(display-mode: standalone)");
      mq.addEventListener("change", notify);
      return () => mq.removeEventListener("change", notify);
    },
    () => window.matchMedia("(display-mode: standalone)").matches,
    () => true,
  );
  const standalone = standaloneMode || installed;
  const [hint, setHint] = useState(false);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setEvent(e as InstallEvent);
    };
    const onInstalled = () => setInstalled(true);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (standalone) return null;

  return (
    <div className="rounded-2xl border border-gold/40 bg-card px-4 py-3">
      <p className="text-sm font-medium">휴대폰에 앱으로 설치할 수 있어요</p>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        홈 화면에 아이콘이 생기고, 주소창 없이 앱처럼 열립니다.
      </p>
      {event ? (
        <button
          type="button"
          className="mt-3 h-10 rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground"
          onClick={async () => {
            await event.prompt();
            await event.userChoice;
            setEvent(null);
          }}
        >
          앱 설치
        </button>
      ) : (
        <>
          <button
            type="button"
            className="mt-3 h-10 rounded-xl border border-border px-4 text-sm"
            onClick={() => setHint((value) => !value)}
          >
            설치 방법 보기
          </button>
          {hint ? (
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              Chrome 오른쪽 위 ⋮ 메뉴 → <b>앱 설치</b> 또는 <b>홈 화면에 추가</b>를 누르세요.
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}
