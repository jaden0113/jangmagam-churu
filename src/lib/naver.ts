import type { BriefData } from "./types";
import { renderMarkdown } from "./markdown";

const NAVER_HOSTS = new Set(["blog.naver.com", "m.blog.naver.com"]);

export function isNaverBlogUrl(value: string) {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && NAVER_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

function slot(index: number, caption: string, file: string) {
  return `\n\n**▼ 차트 ${index}. ${caption}**\n\n(여기에 사진 \`${file}\`을 넣어 주세요)\n\n`;
}

export function naverMarkdown(body: string, data: BriefData, pageUrl: string, external = false) {
  const origin = pageUrl ? new URL(pageUrl).origin : "";
  let next = body;
  data.images.forEach((image, index) => {
    const imageUrl = origin ? `${origin}/media/${data.date}/${image.file}` : image.file;
    const replacement = external
      ? `\n\n![${image.caption}](${imageUrl})\n\n`
      : slot(index + 1, image.caption, image.file);
    next = next.replaceAll(`[[IMAGE:${image.file}]]`, replacement);
  });
  const link = pageUrl ? `\n\n원문과 인터랙티브 차트: ${pageUrl}\n` : "";
  return `${next.trim()}${link}`.trim();
}

export function naverPlain(body: string, data: BriefData, canonical: string) {
  const images = new Map(data.images.map((image, index) => [image.file, { image, index: index + 1 }]));
  const lines: string[] = [];
  for (const line of body.split("\n")) {
    const marker = line.trim().match(/^\[\[IMAGE:([a-zA-Z0-9_.-]+)\]\]$/);
    if (marker) {
      const found = images.get(marker[1]);
      const caption = found?.image.caption ?? marker[1];
      const n = found?.index ?? "";
      lines.push("", `▼ 차트 ${n}. ${caption}`, `(여기에 사진 ${marker[1]}을 넣어 주세요)`, "");
      continue;
    }
    if (line.startsWith("## ")) {
      lines.push("", line.slice(3).trim(), "");
      continue;
    }
    if (line.startsWith("### ")) {
      lines.push("", `▸ ${line.slice(4).trim()}`);
      continue;
    }
    if (line.startsWith("# ")) continue;
    if (line.trim() === "---") {
      lines.push("", "—", "");
      continue;
    }
    lines.push(line.replace(/\*\*(.+?)\*\*/g, "$1").replace(/^- /, "• "));
  }
  if (canonical) lines.push("", `원문과 인터랙티브 차트: ${canonical}`);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function naverHtml(body: string, data: BriefData, pageUrl: string, external = false) {
  return renderMarkdown(naverMarkdown(body, data, pageUrl, external), external);
}
