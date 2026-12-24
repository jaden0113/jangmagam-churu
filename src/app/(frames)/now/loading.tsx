export default function NowLoading() {
  return (
    <div className="pt-4" aria-busy="true" aria-live="polite">
      <p className="text-xs font-medium text-gold">현재 화면을 불러오는 중</p>
      <div className="mt-2 h-8 w-56 animate-pulse rounded-lg bg-muted" />
      <div className="mt-2 h-4 w-72 max-w-full animate-pulse rounded bg-muted/80" />
      <div className="mt-4 grid grid-cols-2 gap-2">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-[4.5rem] animate-pulse rounded-2xl border border-border bg-card" />
        ))}
      </div>
      <div className="mt-5 h-24 animate-pulse rounded-2xl border border-border bg-card" />
      <div className="mt-4 grid grid-cols-2 gap-2">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-24 animate-pulse rounded-2xl border border-border bg-card" />
        ))}
      </div>
    </div>
  );
}
