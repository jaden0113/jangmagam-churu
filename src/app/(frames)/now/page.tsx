import type { Metadata } from "next";
import { NowClient } from "@/components/frames/now-client";
import { MacroStrip } from "@/components/frames/macro-board";
import { InsightPanels } from "@/components/frames/insight-panels";
import { readMacro, serverNowMs } from "@/lib/macro/data";
import { readInsights } from "@/lib/insights/data";
import { loadNow } from "@/lib/market/now";
import { NowDisclaimer } from "@/components/frames/now-disclaimer";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "현재 · 모니터링과 전략" };

export default async function NowPage() {
  const [initial, macro, insights] = await Promise.allSettled([loadNow(), readMacro(), readInsights()]);
  if (initial.status !== "fulfilled") throw initial.reason;
  const serverMs = serverNowMs();
  const macroData = macro.status === "fulfilled" ? macro.value : null;
  const insightsData = insights.status === "fulfilled" ? insights.value : null;
  return (
    <div className="pt-4">
      <h1 className="font-serif text-2xl font-bold leading-tight">현재 · 모니터링과 전략</h1>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">지금 시세, 장 상태, 지표와 규칙 기반 매매 전략이에요.</p>
      <MacroStrip initial={macroData} serverMs={serverMs} />
      <InsightPanels initial={insightsData} serverMs={serverMs} hideFooter />
      <NowClient initial={initial.value} />
      <NowDisclaimer showInsightsNote={Boolean(insightsData)} />
    </div>
  );
}
