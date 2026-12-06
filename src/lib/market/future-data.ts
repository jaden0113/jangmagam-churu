import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { briefsRoot, isDate } from "../paths";

// future.json (pipeline/future.py) 의 화면에서 쓰는 부분만 타입으로 적는다.
export type Describe = {
  n: number;
  up: number;
  down: number;
  upRatio: number;
  upCi95: [number, number];
  mean: number;
  median: number;
  std: number | null;
  meanAbs: number;
  p10: number | null;
  p90: number | null;
  best: number;
  worst: number;
  absVsNormal?: number;
};
export type Horizon = {
  days: number;
  threshold: number;
  mc: { up: number; above: number; below: number; p05: number; p25: number; p50: number; p75: number; p95: number };
  normal: { above: number; below: number };
  historical: { windows: number; up: number; above: number; below: number };
};
export type VolRow = {
  id: string;
  name: string;
  kind: "index" | "stock" | "fx" | "sector";
  members?: string[];
  close?: number;
  closeDate?: string;
  nObs: number;
  periodStart: string;
  periodEnd: string;
  sigmaDailyPct: number;
  sigmaAnnualPct: number;
  sigmaMedianDailyPct: number;
  simulations: number;
  h1: Horizon;
  h5: Horizon;
};
export type FutureEvent = {
  id: string;
  type: "FOMC" | "CPI" | "PPI" | "EMP";
  name: string;
  importance: string;
  dateET: string;
  timeET: string;
  kst: string;
  kstText: string;
  reaction: string;
  ref: string | null;
  withProjections: boolean;
};
export type StudyBlock = {
  events: number;
  period: [string, string] | null;
  all: Record<string, Describe | null>;
  groups: Record<string, { label: string; events: number; stats: Record<string, Describe | null> }>;
};
export type FutureData = {
  asOf: string;
  generatedAt: string;
  disclaimer: string;
  eventTypes: Record<string, { name: string; importance: string; timeET: string; strongLabel: string; weakLabel: string; groupNote: string; why: string }>;
  upcoming: FutureEvent[];
  study: Record<string, StudyBlock>;
  recent: Record<string, { date: string; ref: string | null; signal: string | null; label: string | null; yoy?: number | null; yoyPrev?: number | null }>;
  scenarios: Record<string, { strong: { dir: "up" | "down" | "mixed"; why: string }; weak: { dir: "up" | "down" | "mixed"; why: string } }>;
  universe: { id: string; name: string; region: string; kind: string }[];
  sectors: Record<string, string[]>;
  volatility: VolRow[];
  fed: {
    nextMeeting?: { decisionDateET: string; decisionKST: string; withProjections: boolean };
    targetRange?: { low: number; high: number; asOf: string; source: string };
    effectiveRate?: { value: number; asOf: string; source: string };
    lastStatement?: { date: string; url: string; decisionSentence: string | null; vote: string | null; dissent: string | null; source: string };
    projections?: {
      meeting: string;
      url: string;
      medianFedFunds: Record<string, string>;
      medianPceInflation: Record<string, string>;
      medianUnemployment: Record<string, string>;
      note: string;
      source: string;
    };
    marketRates?: { bill3m: number; effectiveRate: number; spreadBp: number; asOf: string; note: string; source: string; tenYear?: number; curve10y3mBp?: number };
  };
  method: { event: string; volatility: string; groups: string };
  limits: string[];
  unavailable: { item: string; reason: string }[];
  sources: string[];
};

let memo: { key: string; at: number; data: FutureData } | null = null;

/** 가장 최근 날짜 폴더의 future.json. 없으면 null. */
export async function readFuture(): Promise<FutureData | null> {
  let names: string[] = [];
  try {
    names = await readdir(briefsRoot());
  } catch {
    return null;
  }
  const dates = names.filter(isDate).sort((a, b) => (a < b ? 1 : -1));
  for (const date of dates) {
    const file = path.join(briefsRoot(), date, "future.json");
    try {
      if (memo && memo.key === file && Date.now() - memo.at < 60_000) return memo.data;
      const data = JSON.parse(await readFile(file, "utf8")) as FutureData;
      memo = { key: file, at: Date.now(), data };
      return data;
    } catch {
      // try the next older folder
    }
  }
  return null;
}
