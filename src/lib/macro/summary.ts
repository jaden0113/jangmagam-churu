// '미래 핵심 요약'의 첫 줄(가장 가까운 발표)을 만드는 순수 함수. 위쪽 카운트다운 보드(macro.json)와 같은 일정을 쓰도록,
// 16:30 에 굳어 버린 future.json 의 upcoming[0] 이 아니라 렌더 시점의 macro 일정에서 가장 가까운 발표를 고른다.
export type StudyStat = { n: number; upRatio: number; mean: number };
export type NextEvent = { type: string; name: string; kstText: string };

function studyText(s: StudyStat | null | undefined) {
  return s ? ` — 과거 ${s.n}번 중 코스피가 다음 거래일 오른 비율 **${s.upRatio.toFixed(0)}%**(평균 ${s.mean > 0 ? "▲" : "▼"}${Math.abs(s.mean).toFixed(2)}%)` : "";
}

/**
 * @param nearest 지금 기준 가장 가까운 발표(macro 일정). 없으면 future.json 의 것으로 대신한다.
 * @param statted future.json 에서 과거 반응 통계가 있는 가장 가까운 이벤트(고용·CPI·PPI·FOMC).
 */
export function nearestEventLines(
  nearest: NextEvent | null,
  statted: NextEvent | null,
  studyOf: (type: string) => StudyStat | null | undefined,
): string[] {
  const head = nearest ?? statted;
  if (!head) return [];
  const s = studyOf(head.type);
  const lines = [`가장 가까운 이벤트는 **${head.name}**, 한국시간 **${head.kstText}**${studyText(s)}`];
  // 가장 가까운 발표가 통계 대상이 아니면(ISM·JOLTS 등) 통계가 있는 다음 발표를 따로 적어, 한 줄이 서로 다른 이벤트를 섞지 않게 한다.
  if (!s && statted && !(statted.type === head.type && statted.kstText === head.kstText)) {
    lines.push(`과거 반응 통계가 있는 가장 가까운 발표는 **${statted.name}**, 한국시간 **${statted.kstText}**${studyText(studyOf(statted.type))}`);
  }
  return lines;
}
