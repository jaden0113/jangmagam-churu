"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { BellOff, BellRing, Send } from "lucide-react";

import { DEFAULT_JPY_PCT, JPY_PCT_CHOICES, type Prefs } from "@/lib/push/rules";

type BoolKey = Exclude<keyof Prefs, "jpyPct">;
type Config = { ok: boolean; configured: boolean; publicKey: string; deviceCount: number; prefs: Prefs };

const ITEMS: { key: BoolKey; title: string; hint: string }[] = [
  { key: "target", title: "목표가 도달", hint: "관심 종목이 정해 둔 매수·매도 목표가에 닿았을 때" },
  { key: "stop", title: "손절 기준", hint: "보유 종목이 평균단가 -8% 이하이거나 전략이 '손절 검토'일 때" },
  { key: "move", title: "급등락", hint: "보유·관심 종목이 전일 대비 ±3%·5%·8%를 넘을 때(단계마다 한 번)" },
  { key: "release", title: "미국 지표·FOMC 30분 전", hint: "ISM·JOLTS·고용·CPI·PPI·FOMC 발표 30분 전" },
  { key: "rates", title: "미국 10년물 5% 돌파·이탈", hint: "10년물 금리가 5%를 넘거나 5% 아래로 내려올 때(한 번씩)" },
  { key: "jpy", title: "원/엔 급변", hint: "원/100엔(하나은행 고시)이 전 영업일보다 아래 기준 이상 오르거나 내릴 때(영업일·방향마다 한 번)" },
  { key: "night", title: "새벽(00~07시) 알림도 받기", hint: "끄면 한국시간 새벽에 나오는 발표(FOMC 등)와 원/엔 급변은 알리지 않아요" },
];

function keyToBytes(base64: string) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

type Support = "checking" | "unsupported" | "ok";

export function PushSettings() {
  const [support, setSupport] = useState<Support>("checking");
  const [config, setConfig] = useState<Config | null>(null);
  const [subscribed, setSubscribed] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission>("default");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const ok = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    try {
      const response = await fetch("/api/push/config", { cache: "no-store" });
      if (response.ok) setConfig((await response.json()) as Config);
    } catch {
      // 오프라인
    }
    setSupport(ok ? "ok" : "unsupported");
    if (!ok) return;
    setPermission(Notification.permission);
    try {
      const reg = await navigator.serviceWorker.ready;
      setSubscribed(Boolean(await reg.pushManager.getSubscription()));
    } catch {
      setSubscribed(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(timer);
  }, [refresh]);

  async function enable() {
    if (!config?.publicKey) return toast.error("서버에 푸시 키가 설정되지 않았어요.");
    setBusy(true);
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result !== "granted") {
        toast.error("알림 권한이 허용되지 않았어요. 주소창 자물쇠 → 권한에서 알림을 허용해 주세요.");
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(config.publicKey) }));
      const response = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ subscription: sub.toJSON() }),
      });
      if (!response.ok) throw new Error("저장하지 못했어요.");
      toast.success("알림을 켰어요.");
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "알림을 켜지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await fetch("/api/push/unsubscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) });
        await sub.unsubscribe();
      }
      toast.success("이 기기의 알림을 껐어요.");
      await refresh();
    } catch {
      toast.error("알림을 끄지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  async function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]) {
    if (!config) return;
    const next = { ...config.prefs, [key]: value };
    setConfig({ ...config, prefs: next });
    try {
      const response = await fetch("/api/push/prefs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prefs: next }) });
      if (!response.ok) throw new Error();
    } catch {
      setConfig(config);
      toast.error("설정을 저장하지 못했어요.");
    }
  }

  async function test() {
    setBusy(true);
    try {
      const response = await fetch("/api/push/test", { method: "POST" });
      const body = (await response.json()) as { ok?: boolean; message?: string };
      if (body.ok) toast.success("테스트 알림을 보냈어요. 잠시 뒤 알림이 와요.");
      else toast.error(body.message || "보내지 못했어요.");
    } catch {
      toast.error("보내지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-border bg-card px-4 py-5">
        <h2 className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
          {subscribed ? <BellRing className="size-4 text-gold" /> : <BellOff className="size-4" />} 이 기기의 푸시 알림
        </h2>
        {support === "checking" ? <p className="mt-3 text-sm text-muted-foreground">확인하는 중…</p> : null}
        {support === "unsupported" ? (
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            이 브라우저는 푸시 알림을 지원하지 않아요. 안드로이드 크롬에서 열거나, 홈 화면에 설치한 앱에서 켜 주세요.
          </p>
        ) : null}
        {support === "ok" && config && !config.configured ? (
          <p className="mt-3 text-sm leading-6 text-destructive">서버에 푸시 키가 아직 설정되지 않았어요.</p>
        ) : null}
        {support === "ok" && config?.configured ? (
          <>
            <p className="mt-3 text-sm leading-6">
              {subscribed
                ? "켜져 있어요. 아래 조건이 맞으면 이 기기로 알림이 와요."
                : permission === "denied"
                  ? "알림 권한이 차단돼 있어요. 크롬 주소창의 자물쇠(또는 앱 정보) → 권한 → 알림을 허용한 뒤 다시 눌러 주세요."
                  : "버튼을 누르면 알림 허용 창이 떠요. '허용'을 눌러 주세요."}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {subscribed ? (
                <>
                  <button type="button" onClick={test} disabled={busy} className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">
                    <Send className="size-4" /> 테스트 알림 보내기
                  </button>
                  <button type="button" onClick={disable} disabled={busy} className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-sm text-muted-foreground disabled:opacity-50">
                    이 기기 끄기
                  </button>
                </>
              ) : (
                <button type="button" onClick={enable} disabled={busy || permission === "denied"} className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-50">
                  <BellRing className="size-4" /> 알림 켜기
                </button>
              )}
            </div>
            <p className="mt-3 text-[11px] leading-4 text-muted-foreground">등록된 기기 {config.deviceCount}대 · 관리자 로그인 상태에서만 켜고 끌 수 있어요.</p>
          </>
        ) : null}
      </section>

      {config ? (
        <section className="rounded-2xl border border-border bg-card px-4 py-2">
          <h2 className="pb-1 pt-3 text-sm font-medium text-muted-foreground">받을 알림</h2>
          <ul className="divide-y divide-border/70">
            {ITEMS.map((item) => (
              <li key={item.key} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{item.title}</p>
                  <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{item.hint}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={config.prefs[item.key]}
                  aria-label={item.title}
                  onClick={() => setPref(item.key, !config.prefs[item.key])}
                  className={`relative h-7 w-12 shrink-0 rounded-full border transition-colors ${config.prefs[item.key] ? "border-gold/60 bg-gold/30" : "border-border bg-muted"}`}
                >
                  <span className={`absolute top-0.5 size-5 rounded-full transition-all ${config.prefs[item.key] ? "left-[1.6rem] bg-gold" : "left-0.5 bg-muted-foreground/70"}`} />
                </button>
              </li>
            )).flatMap((li, i) =>
              ITEMS[i].key === "jpy" && config.prefs.jpy
                ? [
                    li,
                    <li key="jpyPct" className="pb-3 pt-0">
                      <p className="text-xs text-muted-foreground">원/엔 급변 기준(전 영업일 대비 ±)</p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5" role="radiogroup" aria-label="원/엔 급변 기준">
                        {JPY_PCT_CHOICES.map((pct) => {
                          const on = (config.prefs.jpyPct ?? DEFAULT_JPY_PCT) === pct;
                          return (
                            <button
                              key={pct}
                              type="button"
                              role="radio"
                              aria-checked={on}
                              onClick={() => setPref("jpyPct", pct)}
                              className={`min-h-9 rounded-full border px-3 text-xs font-semibold tabular-nums ${on ? "border-gold/60 bg-gold/15 text-gold" : "border-border text-muted-foreground"}`}
                            >
                              {pct.toFixed(1)}%{pct === DEFAULT_JPY_PCT ? " · 기본" : ""}
                            </button>
                          );
                        })}
                      </div>
                      <p className="mt-1 text-[11px] leading-4 text-muted-foreground">기본 1.0%는 최근 3년 하나은행 원/100엔 하루 변동의 약 90백분위예요(1% 이상 움직인 날은 최근 1년 19일, 한 달에 1~2번).</p>
                    </li>,
                  ]
                : [li],
            )}
          </ul>
        </section>
      ) : null}

      <p className="px-1 text-[11px] leading-5 text-muted-foreground">
        가격 알림은 해당 시장이 열려 있을 때만 보내요(한국거래소·뉴욕거래소 휴장일과 장 마감 후에는 보내지 않아요). 같은 알림은 하루에 한 번만 와요. 5분 간격으로 확인하므로 몇 분 늦을 수 있어요. 투자 권유가 아닙니다.
      </p>
    </div>
  );
}
