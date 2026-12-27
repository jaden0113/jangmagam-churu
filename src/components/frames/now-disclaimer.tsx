import { Disclaimer } from "./ui";

/** /now 인사이트 하단 출처·면책 원문. InsightPanels 와 페이지 하단이 같은 문구를 쓴다. */
export const NOW_INSIGHTS_NOTE =
  "규칙으로 계산한 해석이며 예측·매매 권유가 아닙니다. 자료: 네이버 금융(KRX·원/달러·원/엔 하나은행 고시·달러/엔 레피니티브·유가·달러지수), 미 재무부 par 수익률, Yahoo Finance(10년물·선물), FRED. 한국 수급은 확정치(전 거래일)와 장중 잠정치를 구분해 표시하며, 받지 못한 자료는 \u2018확인 불가\u2019로 흐리게 보입니다.";

export const NOW_STRATEGY_NOTE =
  "아래 전략은 이동평균·RSI·볼린저·피벗·ATR 규칙을 기계적으로 적용한 결과입니다. 뉴스·실적·수급은 반영하지 않습니다.";

/** /now 맨 아래 면책 1회. 인사이트·전략 원문은 그대로 둔다. */
export function NowDisclaimer({ showInsightsNote }: { showInsightsNote: boolean }) {
  return (
    <aside className="mt-5 space-y-2" aria-label="면책">
      <Disclaimer text={NOW_STRATEGY_NOTE} compact />
      {showInsightsNote ? <p className="text-[10.5px] leading-4 text-muted-foreground">{NOW_INSIGHTS_NOTE}</p> : null}
    </aside>
  );
}
