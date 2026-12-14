import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { dataRoot, isDate } from "../paths";
import type { UsSectorsData } from "./types";

export function usSectorsDir() {
  return path.join(dataRoot(), "us-sectors");
}

export function usSectorsFile(session: string) {
  if (!isDate(session)) throw new Error("날짜 형식이 아닙니다.");
  return path.join(usSectorsDir(), `${session}.json`);
}

/** 저장된 세션 날짜(최신순). */
export async function listUsSessions(): Promise<string[]> {
  const names = await readdir(usSectorsDir()).catch(() => [] as string[]);
  return names
    .map((n) => n.replace(/\.json$/, ""))
    .filter((n) => isDate(n))
    .sort()
    .reverse();
}

export async function readUsSectors(session: string): Promise<UsSectorsData | null> {
  try {
    const parsed = JSON.parse(await readFile(usSectorsFile(session), "utf8")) as UsSectorsData;
    return parsed && parsed.session ? parsed : null;
  } catch {
    return null;
  }
}
