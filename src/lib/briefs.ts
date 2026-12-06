import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Brief, BriefData, BriefMeta, BriefStatus } from "./types";
import { briefDir, briefsRoot, isDate } from "./paths";

function statusOf(meta: BriefMeta): BriefStatus {
  if (meta.naverUrl) return "posted";
  if (meta.editedTitle || meta.editedBody) return "edited";
  return "generated";
}

export function bodyWithoutTitle(markdown: string) {
  const lines = markdown.replace(/^\uFEFF/, "").split("\n");
  if (lines[0]?.startsWith("# ")) lines.shift();
  while (lines[0] === "") lines.shift();
  return lines.join("\n").trim();
}

async function readMeta(date: string): Promise<BriefMeta> {
  try {
    const raw = await readFile(path.join(briefDir(date), "meta.json"), "utf8");
    return JSON.parse(raw) as BriefMeta;
  } catch {
    return {};
  }
}

export async function writeMeta(date: string, meta: BriefMeta) {
  const dir = briefDir(date);
  await mkdir(dir, { recursive: true });
  const target = path.join(dir, "meta.json");
  const temp = path.join(dir, ".meta.json.tmp");
  await writeFile(temp, JSON.stringify(meta, null, 2) + "\n", "utf8");
  await rename(temp, target);
}

export async function readBrief(date: string): Promise<Brief | null> {
  if (!isDate(date)) return null;
  try {
    const dir = briefDir(date);
    const [rawData, rawPost, meta] = await Promise.all([
      readFile(path.join(dir, "data.json"), "utf8"),
      readFile(path.join(dir, "post.md"), "utf8"),
      readMeta(date),
    ]);
    const data = JSON.parse(rawData) as BriefData;
    const generatedBody = bodyWithoutTitle(rawPost);
    const title = meta.editedTitle?.trim() || data.title;
    const body = meta.editedBody?.trim() ? meta.editedBody : generatedBody;
    return {
      date,
      data,
      generatedTitle: data.title,
      generatedBody,
      title,
      body,
      meta,
      status: statusOf(meta),
    };
  } catch {
    return null;
  }
}

export async function listBriefs() {
  let names: string[] = [];
  try {
    names = await readdir(briefsRoot());
  } catch {
    return [];
  }
  const dates = names.filter(isDate).sort((a, b) => (a < b ? 1 : -1));
  const briefs = await Promise.all(dates.map((date) => readBrief(date)));
  return briefs.filter((brief): brief is Brief => brief !== null);
}

export async function latestBrief() {
  const briefs = await listBriefs();
  return briefs[0] ?? null;
}

export function quoteById(brief: Brief, id: string) {
  return brief.data.quotes.find((quote) => quote.id === id);
}

export function kospiQuote(brief: Brief) {
  return quoteById(brief, "KS11");
}

/** 이 날짜보다 늦은, 글이 있는 브리프 날짜. 원/달러 잠정 표시를 가리는 데 쓴다. */
export function newerBriefDates(date: string, all: { date: string }[]): string[] {
  return all.map((b) => b.date).filter((d) => d > date);
}
