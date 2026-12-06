import { readFile } from "node:fs/promises";
import path from "node:path";
import { dataRoot } from "../paths";
import type { MacroData } from "./format";

export * from "./format";

export function macroFile() {
  return path.join(dataRoot(), "macro", "macro.json");
}

export async function readMacro(): Promise<MacroData | null> {
  try {
    const parsed = JSON.parse(await readFile(macroFile(), "utf8")) as MacroData;
    return Array.isArray(parsed.events) ? parsed : null;
  } catch {
    return null;
  }
}

/** 서버 렌더 시각(ms). 화면 쪽 카운트다운이 기기 시계 오차를 보정하는 기준. */
export function serverNowMs() {
  return Date.now();
}
