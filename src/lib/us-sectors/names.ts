// 미국장 탭 표시 이름. 저장된 파일에는 만들 때의 이름이 들어 있어서, 화면을 그릴 때 매핑(pipeline/us_sector_map.json)의
// 최신 한글 이름을 다시 입힌다. 매핑이 나중에 바뀌어도 이미 저장된 거래일에 바로 반영된다.
import type { UsSectorsData, UsStockRow } from "./types.ts";

export type KoNames = Readonly<Record<string, string>>;

/** us_sector_map.json 의 tickers 에서 한글 이름만 뽑는다. */
export function koNamesFromMap(mapping: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const tickers = (mapping as { tickers?: Record<string, { ko?: unknown }> } | null)?.tickers;
  if (!tickers || typeof tickers !== "object") return out;
  for (const [symbol, entry] of Object.entries(tickers)) {
    if (entry && typeof entry.ko === "string" && entry.ko.trim()) out[symbol] = entry.ko.trim();
  }
  return out;
}

function rename(row: UsStockRow, names: KoNames): UsStockRow {
  const ko = names[row.symbol];
  if (!ko || (row.name === ko && row.hasKo)) return row;
  return { ...row, name: ko, hasKo: true };
}

/** 거래대금·등락률 목록의 이름을 매핑의 한글 이름으로 바꾼 새 객체를 돌려준다(매핑이 없으면 저장된 이름 그대로). */
export function applyKoNames(data: UsSectorsData, names: KoNames): UsSectorsData {
  if (!Object.keys(names).length) return data;
  return {
    ...data,
    valueTop: { ...data.valueTop, items: (data.valueTop?.items ?? []).map((r) => rename(r, names)) },
    gainers: { ...data.gainers, items: (data.gainers?.items ?? []).map((r) => rename(r, names)) },
  };
}
