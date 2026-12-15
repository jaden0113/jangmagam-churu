import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { dataRoot, isDate, repoRoot } from "../paths";
import { applyKoNames, koNamesFromMap, type KoNames } from "./names";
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
    if (!parsed || !parsed.session) return null;
    return applyKoNames(parsed, await readKoNames());
  } catch {
    return null;
  }
}

let koCache: { mtime: number; names: KoNames } | null = null;

/** pipeline/us_sector_map.json 의 한글 이름. 파일이 바뀌면 다시 읽고, 읽지 못하면 빈 표(저장된 이름 그대로). */
export async function readKoNames(): Promise<KoNames> {
  const file = path.join(repoRoot(), "pipeline", "us_sector_map.json");
  try {
    const { mtimeMs } = await stat(file);
    if (koCache && koCache.mtime === mtimeMs) return koCache.names;
    const names = koNamesFromMap(JSON.parse(await readFile(file, "utf8")));
    koCache = { mtime: mtimeMs, names };
    return names;
  } catch {
    return {};
  }
}
