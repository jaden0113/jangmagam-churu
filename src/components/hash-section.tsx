"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

function detailsForHash(want: string): HTMLDetailsElement | null {
  const el = document.getElementById(want);
  if (!el) return null;
  if (el instanceof HTMLDetailsElement) return el;
  const nested = el.querySelector("details");
  if (nested instanceof HTMLDetailsElement) return nested;
  const parent = el.closest("details");
  return parent instanceof HTMLDetailsElement ? parent : null;
}

function openHashDetails(want: string, scroll: boolean) {
  const details = detailsForHash(want);
  if (!details) return;
  details.open = true;
  if (scroll) details.scrollIntoView({ block: "start" });
}

/** 접힌 해설. URL hash 가 이 id 이면 펼치고, 펼치면 hash 를 바꿔 그 상태를 공유할 수 있다. */
export function HashSection({
  id,
  title,
  children,
  defaultOpen = false,
  accent = false,
}: {
  id: string;
  title: string;
  children: ReactNode;
  defaultOpen?: boolean;
  accent?: boolean;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(defaultOpen);
  const skipToggleHash = useRef(true);
  useEffect(() => {
    skipToggleHash.current = false;
    const apply = () => {
      const want = decodeURIComponent(window.location.hash.replace(/^#/, ""));
      if (want !== id) return;
      setOpen(true);
      openHashDetails(want, true);
    };
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a");
      const href = link?.getAttribute("href") ?? "";
      if (!href.startsWith("#") || href === "#") return;
      const want = decodeURIComponent(href.slice(1));
      if (want !== id) return;
      setOpen(true);
      openHashDetails(want, true);
    };
    apply();
    window.addEventListener("hashchange", apply);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("hashchange", apply);
      document.removeEventListener("click", onClick);
    };
  }, [id]);
  return (
    <details
      id={id}
      ref={ref}
      open={open}
      className={`group scroll-mt-28 rounded-2xl border bg-card ${accent ? "border-gold/55" : "border-border"}`}
      onToggle={(event) => {
        const next = event.currentTarget.open;
        setOpen(next);
        if (skipToggleHash.current) return;
        if (next && window.location.hash !== `#${id}`) history.replaceState(null, "", `#${id}`);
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
