import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { AssetNav } from "@/components/me/asset-nav";
import { isAuthed } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function MeLayout({ children }: { children: React.ReactNode }) {
  if (!(await isAuthed())) redirect("/admin/login?next=/me");
  return (
    <AppShell>
      <div className="pt-5">
        <AssetNav />
        {children}
      </div>
    </AppShell>
  );
}
