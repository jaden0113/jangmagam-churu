import type { Metadata } from "next";
import { PushSettings } from "@/components/me/push-settings";
import { PageHead } from "@/components/me/page-head";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "알림 설정", robots: { index: false, follow: false } };

export default function SettingsPage() {
  return (
    <>
      <PageHead eyebrow="내 자산" title="알림 설정" />
      <PushSettings />
    </>
  );
}
