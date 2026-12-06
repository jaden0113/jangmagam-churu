import type { Metadata } from "next";
import Link from "next/link";
import { BriefView } from "@/components/brief-view";
import { listBriefs, newerBriefDates } from "@/lib/briefs";
import { addDays, krHoliday } from "@/lib/market/calendar";
import { isDate, seoulToday } from "@/lib/paths";

const KO_DAY = ["일", "월", "화", "수", "목", "금", "토"];
type Chip = { date: string; kind: "brief" | "holiday" | "missing"; reason?: string };

/** 최근 거래일 순으로: 브리핑 있는 날은 링크, 휴장일은 사유, 거래일인데 브리핑이 없으면 '없음'. 주말은 건너뜀. */
function buildChips(briefDates: Set<string>): Chip[] {
  const chips: Chip[] = [];
  const today = seoulToday();
  const oldest = [...briefDates].sort()[0] ?? today; // 첫 브리핑보다 이전은 '없음'으로 보여주지 않는다
  let cursor = today;
  for (let i = 0; i < 24 && chips.length < 8 && cursor >= oldest; i += 1, cursor = addDays(cursor, -1)) {
    const reason = krHoliday(cursor);
    if (reason === "주말") continue;
    if (reason) chips.push({ date: cursor, kind: "holiday", reason });
    else if (briefDates.has(cursor)) chips.push({ date: cursor, kind: "brief" });
    else if (cursor !== today) chips.push({ date: cursor, kind: "missing" });
  }
  return chips;
}

const chipLabel = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return `${m}/${d}(${KO_DAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]})`;
};

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "과거 · 마감 분석" };

export default async function PastPage({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  const { d } = await searchParams;
  const briefs = await listBriefs();
  const brief = (d && isDate(d) ? briefs.find((b) => b.date === d) : null) ?? briefs[0] ?? null;
  const chips = buildChips(new Set(briefs.map((b) => b.date)));
  // 칩 범위 밖의 브리핑을 보고 있을 때도 현재 날짜를 칩에 보이게 한다
  if (brief && !chips.some((c) => c.date === brief.date)) chips.push({ date: brief.date, kind: "brief" });
  return (
    <div className="pt-4">
      <p className="text-xs leading-5 text-muted-foreground">과거 · 지난 장이 왜 그렇게 움직였는지 마감 후 정리한 글이에요.</p>
      {chips.length > 1 ? (
        <nav aria-label="날짜 선택" className="-mx-4 mt-2.5 flex gap-1.5 overflow-x-auto px-4 pb-1">
          {chips.map((c) =>
            c.kind === "brief" ? (
              <Link
                key={c.date}
                href={`/past?d=${c.date}`}
                aria-current={brief?.date === c.date ? "page" : undefined}
                className={`min-h-10 shrink-0 rounded-full border px-3.5 text-sm leading-10 tabular-nums ${
                  brief?.date === c.date ? "border-gold bg-gold/15 font-semibold text-gold" : "border-border text-muted-foreground"
                }`}
              >
                {chipLabel(c.date)}
              </Link>
            ) : (
              <span
                key={c.date}
                title={c.kind === "holiday" ? `휴장(${c.reason})` : "브리핑 없음"}
                className="min-h-10 shrink-0 rounded-full border border-dashed border-border px-3.5 text-sm leading-10 tabular-nums text-muted-foreground/60"
              >
                {chipLabel(c.date)} <span className="text-xs">{c.kind === "holiday" ? `휴장·${c.reason}` : "없음"}</span>
              </span>
            ),
          )}
        </nav>
      ) : null}
      <div className="mt-4">
        {brief ? (
          <BriefView brief={brief} newerDates={newerBriefDates(brief.date, briefs)} />
        ) : (
          <p className="text-sm leading-6 text-muted-foreground">거래일 오후 4시 30분 이후에 마감 브리핑이 올라와요.</p>
        )}
      </div>
      <p className="mt-6 text-center">
        <Link href="/archive" className="inline-flex min-h-11 items-center text-sm text-gold">
          지난 마감 전체 보기 →
        </Link>
      </p>
    </div>
  );
}
