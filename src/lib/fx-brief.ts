/** 브리프 원/달러가 아직 잠정(다음 영업일 고시 행이 없음)인지, 본문에 '잠정' 라벨을 붙이는 순수 함수. */

export type BriefFxMeta = { final: boolean; asOf?: string; round?: number | null; checkedAt?: string };

/**
 * fx.final === false 이면 잠정. 다만 이 날짜보다 늦은 브리프가 있으면(그 날 고시 행이 이미 있었음)
 * 표시는 확정으로 본다. 예: 12/2 data.fx.final 이 아침 대조만 하고 값을 안 고쳐서 false 로 남은 경우.
 */
export function briefFxProvisional(fx: BriefFxMeta | null | undefined, briefDate: string, newerBriefDates: readonly string[] = []): boolean {
  if (!fx || fx.final !== false) return false;
  return !newerBriefDates.some((d) => d > briefDate);
}

const HAS_LABEL = /잠정/;

/** 원/달러 금액·제목·근거 줄 옆에 '잠정'을 붙인다. 이미 있으면 다시 붙이지 않는다. */
export function annotateFxProvisional(markdown: string): string {
  let out = markdown.replace(/\*\*원\/달러 ([^*]+)\*\*/g, (all, inner: string) => (HAS_LABEL.test(inner) ? all : `**원/달러 ${inner} · 잠정**`));
  out = out.replace(/(^|\n)(### 원\/달러 환율)(?![\s\S]{0,40}잠정)/, (_, pre, h) => `${pre}${h} · 잠정`);
  // 원/달러 섹션의 종가 줄만 잠정으로 바꾼다. 삼성전자·SK하이닉스 등 다른 '종가 **…원**' 줄은 그대로 둔다.
  out = out.replace(/(### 원\/달러 환율(?:\s*·\s*잠정)?\s*\n+)- 종가 (\*\*[^*]*원\*\*)/g, (all, h, val) =>
    HAS_LABEL.test(all.replace(h, "")) ? all : `${h}- 잠정 ${val}`,
  );
  out = out.replace(/(근거:[^\n]*원\/달러[^\n]*)/g, (line) => (HAS_LABEL.test(line) ? line : `${line} · 잠정`));
  return out;
}
