import { readPortfolio } from "../portfolio/store";

/** 로그인한 경우에만 호출한다. 보유·관심 종목 원본만 읽는다(시세는 now.ts가 함께 받는다). */
export async function loadWatchOnly() {
  const data = await readPortfolio();
  return { holdings: data.holdings, watchlist: data.watchlist };
}
