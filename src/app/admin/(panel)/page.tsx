import type { Metadata } from "next";
import Link from "next/link";
import { GenerateForm } from "@/components/admin/generate-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { listBriefs } from "@/lib/briefs";
import { seoulToday } from "@/lib/paths";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "브리프 목록",
  robots: { index: false, follow: false },
};

const labels = { generated: "생성됨", edited: "수정됨", posted: "게시됨" } as const;

export default async function AdminHomePage() {
  const briefs = await listBriefs();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-serif text-3xl">브리프</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          평일 16:30(한국시간)에 그날 종가가 있으면 자동으로 만들어집니다. 여기서 날짜를 집어 다시 만들 수도 있습니다.
        </p>
      </div>
      <GenerateForm today={seoulToday()} />
      {briefs.length === 0 ? (
        <p className="text-muted-foreground">아직 브리프가 없습니다. 위에서 거래일을 지정해 만드세요.</p>
      ) : (
        <ul className="space-y-3">
          {briefs.map((brief) => {
            const kospi = brief.data.quotes.find((quote) => quote.id === "KS11");
            return (
              <li key={brief.date} className="rounded-2xl border border-border bg-card p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-muted-foreground">{brief.date}</span>
                  <Badge variant={brief.status === "posted" ? "default" : brief.status === "edited" ? "secondary" : "outline"}>
                    {labels[brief.status]}
                  </Badge>
                  <span className={`text-sm tabular-nums ${ (kospi?.changePct ?? 0) >= 0 ? "text-up" : "text-down"}`}>
                    코스피 {kospi?.changePctText}
                  </span>
                </div>
                <p className="mt-2 font-medium leading-6">{brief.title}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button variant="outline" className="h-9" render={<Link href={`/brief/${brief.date}`} />}>
                    공개 페이지
                  </Button>
                  <Button variant="outline" className="h-9" render={<Link href={`/admin/brief/${brief.date}`} />}>
                    편집
                  </Button>
                  <Button className="h-9" render={<Link href={`/admin/brief/${brief.date}?view=naver`} />}>
                    네이버 블로그에 포스팅
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
