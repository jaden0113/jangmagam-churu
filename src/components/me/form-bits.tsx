"use client";

import { toast } from "sonner";

export const inputClass =
  "h-12 w-full rounded-xl border border-input bg-background px-3 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40";

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint ? <span className="block text-xs leading-5 text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

export function PrimaryButton({
  children,
  pending,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { pending?: boolean }) {
  return (
    <button
      {...rest}
      disabled={pending || rest.disabled}
      className={`h-12 w-full rounded-xl bg-primary text-base font-semibold text-primary-foreground transition-opacity disabled:opacity-50 ${rest.className ?? ""}`}
    >
      {children}
    </button>
  );
}

export function DangerButton({ children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...rest}
      className="h-12 w-full rounded-xl border border-destructive/50 text-base font-medium text-destructive disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export async function call(method: "POST" | "PATCH" | "DELETE", url: string, body?: unknown) {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("인터넷 연결을 확인해 주세요.");
  }
  const json = (await response.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
  if (response.status === 401) {
    window.location.assign(new URL("/admin/login?next=/me", window.location.origin).href);
    throw new Error("로그인이 필요합니다.");
  }
  if (!response.ok || !json?.ok) throw new Error(json?.message || "처리하지 못했습니다.");
  return json;
}

export function fail(error: unknown) {
  toast.error(error instanceof Error ? error.message : "처리하지 못했습니다.");
}

export function todayKst() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
}
