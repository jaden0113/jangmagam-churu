import { marked } from "marked";
import sanitizeHtml from "sanitize-html";

marked.setOptions({ gfm: true, breaks: false });

const baseTags = ["p", "h2", "h3", "ul", "ol", "li", "strong", "em", "a", "hr", "br", "blockquote", "code"];

// ▲4.34% / ▼12.82% / ▲204.47포인트 (+4.34%) 처럼 화살표로 시작하는 등락 표기를 찾는다.
const MOVE = /([▲▼])([\d.,]+(?:%|bp)?(?:포인트|원)?(?:\s\([+\-][\d.,]+(?:%|원)?\))?)/g;

/** 화면용: 등락 표기에 한국식 색(빨강=상승, 파랑=하락)을 입힌다. 새니타이즈가 끝난 HTML에만 적용한다. */
export function colorizeMoves(html: string) {
  return html.replace(MOVE, (_all, mark: string, rest: string) => {
    const cls = mark === "▲" ? "mv-up" : "mv-down";
    return `<span class="${cls}">${mark}${rest}</span>`;
  });
}

export function renderMarkdown(markdown: string, allowImages = false, colorize = false) {
  const raw = marked.parse(markdown, { async: false }) as string;
  const clean = sanitizeHtml(raw, {
    allowedTags: allowImages ? [...baseTags, "img"] : baseTags,
    allowedAttributes: {
      a: ["href", "rel", "target"],
      img: ["src", "alt"],
    },
    allowedSchemes: ["http", "https"],
  });
  return colorize ? colorizeMoves(clean) : clean;
}
