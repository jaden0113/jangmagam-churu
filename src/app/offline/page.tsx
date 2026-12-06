import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "오프라인",
  robots: { index: false, follow: false },
};

export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center px-6 text-center">
      <p className="font-serif text-2xl text-gold">장마감 츄르</p>
      <h1 className="mt-6 text-xl font-medium">지금은 인터넷이 연결되어 있지 않아요</h1>
      <p className="mt-3 text-sm leading-6 text-muted-foreground">
        최근에 열어 본 화면은 저장되어 있어서 그대로 볼 수 있어요. 시세와 새 글은 연결되면 다시 불러옵니다.
      </p>
      <a
        href="/me"
        className="mt-8 inline-flex h-11 items-center rounded-xl bg-primary px-6 text-sm font-medium text-primary-foreground"
      >
        다시 시도
      </a>
    </main>
  );
}
