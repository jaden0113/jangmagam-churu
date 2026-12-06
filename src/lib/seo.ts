const SITE = "장마감 츄르";

/** 페이지 openGraph 는 layout 의 title 템플릿을 거치지 않으므로 직접 붙인다. */
export function ogTitle(title: string) {
  return title.includes(SITE) ? title : `${title} · ${SITE}`;
}
