import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/admin/login-form";
import { isAuthed } from "@/lib/auth";

export const metadata: Metadata = {
  title: "관리자 로그인",
  robots: { index: false, follow: false },
};

function safeNext(value: string | undefined) {
  return value && /^\/(me|admin)(\/[A-Za-z0-9_\-/]*)?$/.test(value) ? value : "/admin";
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = safeNext((await searchParams).next);
  if (await isAuthed()) redirect(next);
  return (
    <main className="mx-auto flex min-h-full max-w-md flex-col justify-center px-4 py-16">
      <p className="font-serif text-2xl">장마감 츄르</p>
      <h1 className="mt-6 text-xl font-medium">관리자 로그인</h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        비밀번호는 서버 환경 변수에만 있습니다. 이 화면 주소는 검색에 올리지 않습니다.
      </p>
      <div className="mt-6">
        <LoginForm next={next} />
      </div>
    </main>
  );
}
