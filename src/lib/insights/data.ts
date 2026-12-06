import { readFile } from "node:fs/promises";
import path from "node:path";
import { dataRoot } from "../paths";
import type { InsightsData } from "./format";

export * from "./format";

export function insightsFile() {
  return path.join(dataRoot(), "insights", "insights.json");
}

export async function readInsights(): Promise<InsightsData | null> {
  try {
    const parsed = JSON.parse(await readFile(insightsFile(), "utf8")) as InsightsData;
    return parsed && parsed.framework && Array.isArray(parsed.framework.items) ? parsed : null;
  } catch {
    return null;
  }
}
