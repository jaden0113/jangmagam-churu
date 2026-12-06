import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** 예전 주소. 브리핑은 '과거' 탭으로 옮겼습니다. */
export default function MeBriefPage() {
  redirect("/past");
}
