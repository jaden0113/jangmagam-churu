import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-20">
      <p className="text-sm text-gold">장마감 츄르</p>
      <h1 className="mt-2 font-serif text-3xl">그 페이지는 없습니다</h1>
      <p className="mt-3 text-muted-foreground">날짜를 다시 확인하거나 지난 마감 목록으로 돌아가 주세요.</p>
      <Link href="/archive" className="mt-6 inline-block text-gold underline-offset-2 hover:underline">
        지난 마감
      </Link>
    </main>
  );
}
