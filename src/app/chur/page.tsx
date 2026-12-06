import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

const TABS: Record<string, string> = { past: "/past", now: "/now", future: "/future" };

/** 츄르 바로가기: 기본은 현재(/now). ?tab=past|now|future 로 시점을 고를 수 있다. 실제 화면은 (frames) 의 /past·/now·/future 가 같은 상단 탭을 공유한다. */
export default async function ChurPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  redirect(TABS[tab ?? ""] ?? "/now");
}
