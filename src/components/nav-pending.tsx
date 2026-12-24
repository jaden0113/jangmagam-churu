"use client";

import { useLinkStatus } from "next/link";

/** Link 자식으로 넣어 전환 중임을 바로 보여 준다. 레이아웃이 흔들리지 않게 자리는 항상 차지한다. */
export function NavPending({ className = "" }: { className?: string }) {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden
      className={`inline-block size-1.5 shrink-0 rounded-full bg-gold transition-opacity ${pending ? "animate-pulse opacity-100" : "opacity-0"} ${className}`}
    />
  );
}
