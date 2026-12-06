"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { useState, useTransition } from "react";

/** Re-fetches server data every few minutes while the app is open and visible. */
export function AutoRefresh({ everySeconds = 180 }: { everySeconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const timer = setInterval(tick, everySeconds * 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [router, everySeconds]);
  return null;
}

export function RefreshButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [spun, setSpun] = useState(false);
  return (
    <button
      type="button"
      aria-label="새로고침"
      onClick={() => {
        setSpun(true);
        start(() => router.refresh());
      }}
      className="flex size-10 items-center justify-center rounded-full border border-border text-muted-foreground active:bg-muted"
    >
      <RefreshCw className={`size-4 ${pending ? "animate-spin" : spun ? "" : ""}`} />
    </button>
  );
}
