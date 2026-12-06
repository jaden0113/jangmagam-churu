import type { Metadata } from "next";
import { FutureView } from "@/components/frames/future-view";
import { Disclaimer } from "@/components/frames/ui";
import { MacroBoard } from "@/components/frames/macro-board";
import { readFuture } from "@/lib/market/future-data";
import { readMacro, serverNowMs } from "@/lib/macro/data";
import { readInsights } from "@/lib/insights/data";
import { BokCard } from "@/components/frames/insight-v15";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "미래 · 이벤트 영향과 확률" };

export default async function FuturePage() {
  const [data, macro, insights] = await Promise.all([readFuture(), readMacro(), readInsights()]);
  const serverMs = serverNowMs();
  return (
    <div className="pt-4">
      <h1 className="font-serif text-2xl font-bold leading-tight">미래 · 이벤트 영향과 확률</h1>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">발표 시각(한국시간) 카운트다운과 예상·실제·서프라이즈, 그리고 발표 전후 과거 반응과 지금 변동성으로 본 상·하방 확률이에요.</p>
      <MacroBoard initial={macro} serverMs={serverMs} insights={insights} />
      <BokCard bok={insights?.bok} />
      {data ? (
        <FutureView data={data} macro={macro} nowMs={serverMs} />
      ) : (
        <div className="mt-4 space-y-3">
          <Disclaimer />
          <p className="rounded-2xl border border-border bg-card px-4 py-5 text-sm leading-6 text-muted-foreground">
            아직 미래 분석 자료가 만들어지지 않았어요. 서버가 시작된 뒤 몇 분 안에, 그리고 평일 16:30 마감 작업 뒤에 자동으로 만들어져요. 잠시 후 다시 열어 주세요.
          </p>
        </div>
      )}
    </div>
  );
}
