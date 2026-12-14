import type { Metadata } from "next";
import Link from "next/link";
import { ScrollTopButton } from "@/components/us/scroll-top";
import { UsSectorsView } from "@/components/us/us-sectors-view";
import { isDate } from "@/lib/paths";
import { listUsSessions, readUsSectors } from "@/lib/us-sectors/data";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "미국장 · 주도섹터" };

const KO_DAY = ["일", "월", "화", "수", "목", "금", "토"];
const chipLabel = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return `${m}/${d}(${KO_DAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]})`;
};

export default async function UsPage({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  const { d } = await searchParams;
  const sessions = await listUsSessions();
  const session = d && isDate(d) && sessions.includes(d) ? d : sessions[0];
  const data = session ? await readUsSectors(session) : null;
  const chips = sessions.slice(0, 8);
  if (session && !chips.includes(session)) chips.push(session);
  return (
    <div className="pt-4">
      <h1 className="font-serif text-2xl font-bold leading-tight">미국장 주도섹터</h1>
      <p className="mt-1 text-xs leading-5 text-muted-foreground break-keep">어디에 돈이 몰렸고, 무엇이 많이 올랐고, 어느 섹터가 강했는지 한 번에 봐요.</p>
      {chips.length > 1 ? (
        <nav aria-label="미국 거래일 선택" className="-mx-4 mt-2.5 flex gap-1.5 overflow-x-auto px-4 pb-1">
          {chips.map((c) => (
            <Link
              key={c}
              href={`/us?d=${c}`}
              aria-current={c === session ? "page" : undefined}
              className={`min-h-10 shrink-0 rounded-full border px-3.5 text-sm leading-10 tabular-nums ${
                c === session ? "border-gold bg-gold/15 font-semibold text-gold" : "border-border text-muted-foreground"
              }`}
            >
              {chipLabel(c)}
            </Link>
          ))}
        </nav>
      ) : null}
      <UsSectorsView data={data} />
      <ScrollTopButton />
    </div>
  );
}
