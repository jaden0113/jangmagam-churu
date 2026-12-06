"use client";

// 한 화면에 원/달러가 두 값으로 보이지 않게 하는 클라이언트 공용 저장소.
// 타일(/api/now, 45초 캐시)·삼각 환율(/api/fx)·매크로 표(인사이트)가 각자 받은 하나은행 현재 고시를 여기에 올리고,
// 모든 표시는 '고시 시각이 가장 늦은 값' 하나만 읽는다. 시각이 같으면 나중에 받은 값.
import { useSyncExternalStore } from "react";

export type UsdKrwObs = { price: number; change: number; pct: number | null; at: string | null; src: string };

let cur: UsdKrwObs | null = null;
const subs = new Set<() => void>();

const ms = (at: string | null) => (at ? new Date(at).getTime() : NaN);

/** 더 새로운(또는 같은 시각의) 관측만 받아들인다. 시각이 없는 값은 아직 아무 값도 없을 때만. */
export function publishUsdKrw(raw: UsdKrwObs) {
  if (!Number.isFinite(raw.price) || raw.price <= 0) return;
  const obs = { ...raw, at: raw.at && !Number.isNaN(ms(raw.at)) ? new Date(raw.at).toISOString() : null };
  if (cur) {
    const a = ms(cur.at);
    const b = ms(obs.at);
    if (Number.isNaN(b)) return;
    if (!Number.isNaN(a) && b < a) return;
    if (cur.price === obs.price && cur.change === obs.change && cur.at === obs.at) return;
  }
  cur = obs;
  subs.forEach((f) => f());
}

export function useUsdKrw(): UsdKrwObs | null {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => cur,
    () => null,
  );
}

export function resetUsdKrwForTest() {
  cur = null;
}

export const currentUsdKrw = () => cur;
