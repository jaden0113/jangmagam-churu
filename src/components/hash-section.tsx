"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** 접힌 해설. URL hash 가 이 id 이면 펼치고, 펼치면 hash 를 바꿔 그 상태를 공유할 수 있다. */
export function HashSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const apply = () => {
      const want = decodeURIComponent(window.location.hash.replace(/^#/, ""));
      if (want !== id || !ref.current) return;
      ref.current.open = true;
      ref.current.scrollIntoView({ block: "start" });
    };
    apply();
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
  }, [id]);
  return (
    <details
      id={id}
      ref={ref}
      className="group scroll-mt-28 rounded-2xl border border-border bg-card"
      onToggle={(event) => {
        const el = event.currentTarget;
        if (el.open && window.location.hash !== `#${id}`) history.replaceState(null, "", `#${id}`);
      }}
    >
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-[0.9375rem] font-semibold [&::-webkit-details-marker]:hidden">
        <span>{title}</span>
        <span aria-hidden className="text-sm text-muted-foreground transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="space-y-3 border-t border-border px-3 pb-4 pt-3">{children}</div>
    </details>
  );
}
