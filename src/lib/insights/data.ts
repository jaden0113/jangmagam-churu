import { readFile } from "node:fs/promises";
import path from "node:path";
import { dataRoot } from "../paths";
import { publicInsightErrors, type InsightsData } from "./format";

export * from "./format";

export function insightsFile() {
  return path.join(dataRoot(), "insights", "insights.json");
}

export async function readInsights(): Promise<InsightsData | null> {
  try {
    const parsed = JSON.parse(await readFile(insightsFile(), "utf8")) as InsightsData;
    if (!(parsed && parsed.framework && Array.isArray(parsed.framework.items))) return null;
    if (parsed.errors?.length) {
      console.warn("insights fetch errors", parsed.errors);
      parsed.errors = publicInsightErrors(parsed.errors);
    }
    return parsed;
  } catch {
    return null;
  }
}
