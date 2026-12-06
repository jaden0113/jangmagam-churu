import type { ReactNode } from "react";

const MOVE = /([▲▼])([\d.,]+(?:%|bp)?(?:포인트|원)?(?:\s\([+\-][\d.,]+(?:%|원)?\))?)/g;

function colored(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const match of text.matchAll(MOVE)) {
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    out.push(
      <span key={`${keyBase}-${n++}`} className={`font-semibold tabular-nums ${match[1] === "▲" ? "text-up" : "text-down"}`}>
        {match[0]}
      </span>,
    );
    last = at + match[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** **굵게** 와 ▲▼ 색을 입힌 한 줄. 파이프라인이 쓴 요약 줄을 그대로 보여 줄 때 쓴다. */
export function RichLine({ text }: { text: string }) {
  const pieces = text.split(/\*\*(.+?)\*\*/g);
  return (
    <>
      {pieces.map((piece, index) =>
        index % 2 === 1 ? (
          <strong key={index} className="font-bold text-foreground">
            {colored(piece, `b${index}`)}
          </strong>
        ) : (
          <span key={index}>{colored(piece, `t${index}`)}</span>
        ),
      )}
    </>
  );
}
