import type { Metadata } from "next";
import Link from "next/link";
import { listBriefs } from "@/lib/briefs";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "지난 마감",
  description: "날짜별 마감 브리프 목록입니다.",
  alternates: { canonical: "/archive" },
};

export default async function ArchivePage() {
  const briefs = await listBriefs();
  return (
    <section>
      <p className="text-sm text-gold">아카이브</p>
      <h1 className="mt-2 font-serif text-3xl">지난 마감</h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">거래일마다 한 장입니다. 휴장일에는 글이 없습니다.</p>
      {briefs.length === 0 ? (
        <p className="mt-10 text-muted-foreground">아직 저장된 브리프가 없습니다.</p>
      ) : (
        <ul className="mt-6 divide-y divide-border border-y border-border">
          {briefs.map((brief) => {
            const kospi = brief.data.quotes.find((quote) => quote.id === "KS11");
            const up = (kospi?.changePct ?? 0) > 0;
            const down = (kospi?.changePct ?? 0) < 0;
            return (
              <li key={brief.date}>
                <Link href={`/brief/${brief.date}`} className="flex items-start justify-between gap-4 py-4">
                  <span>
                    <span className="block text-xs text-muted-foreground">
                      {brief.date} {brief.data.weekday}
                    </span>
                    <span className="mt-1 block font-medium leading-6">{brief.title}</span>
                  </span>
                  <span className={`shrink-0 pt-4 text-sm tabular-nums ${up ? "text-up" : down ? "text-down" : "text-muted-foreground"}`}>
                    코스피 {kospi?.changePctText ?? "—"}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
