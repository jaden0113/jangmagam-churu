import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const IMAGE_FILES = [
  "01_kospi_kosdaq.png",
  "02_samsung_skhynix.png",
  "03_us_fx_yield.png",
  "04_daily_table.png",
] as const;

export function isDate(value: string) {
  if (!DATE_RE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

export function repoRoot() {
  return process.env.PIPELINE_ROOT || process.cwd();
}

export function dataRoot() {
  return process.env.DATA_DIR || path.join(repoRoot(), "data");
}

export function briefsRoot() {
  return path.join(dataRoot(), "briefs");
}

export function briefDir(date: string) {
  if (!isDate(date)) throw new Error("날짜 형식이 아닙니다.");
  return path.join(briefsRoot(), date);
}

export function siteUrl() {
  const candidates = [
    process.env.SITE_URL_FILE,
    path.join(process.cwd(), "data", "public-url.txt"),
    path.join(process.cwd(), "public-url.txt"),
  ].filter((value): value is string => Boolean(value));
  for (const file of candidates) {
    try {
      if (!existsSync(/*turbopackIgnore: true*/ file)) continue;
      const fromFile = readFileSync(/*turbopackIgnore: true*/ file, "utf8").trim().split(/\s+/)[0];
      if (/^https?:\/\//i.test(fromFile)) return fromFile.replace(/\/$/, "");
    } catch {
      // try the next location
    }
  }
  // No tunnel files (e.g. inside the Railway container): use runtime env first. SITE_URL is read at
  // runtime; NEXT_PUBLIC_SITE_URL is baked in at build time, so it comes after the runtime values.
  const railway = process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : "";
  const raw = process.env.SITE_URL || railway || process.env.NEXT_PUBLIC_SITE_URL || "http://127.0.0.1:3847";
  return raw.replace(/\/$/, "");
}

export function seoulToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function pythonBin() {
  if (process.env.PYTHON_BIN) return process.env.PYTHON_BIN;
  return path.join(repoRoot(), ".venv/bin/python");
}
