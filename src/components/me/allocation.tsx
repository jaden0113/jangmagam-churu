import { PALETTE } from "@/lib/portfolio/compute";
import { fmtNum } from "@/lib/format";

export type Slice = { label: string; weight: number };

function group(slices: Slice[]) {
  const sorted = [...slices].sort((a, b) => b.weight - a.weight);
  const head = sorted.slice(0, 7);
  const rest = sorted.slice(7).reduce((sum, s) => sum + s.weight, 0);
  return rest > 0 ? [...head, { label: "기타", weight: rest }] : head;
}

export function AllocationBar({ slices }: { slices: Slice[] }) {
  const items = group(slices);
  return (
    <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label="비중">
      {items.map((item, index) => (
        <div key={item.label} style={{ width: `${item.weight}%`, background: PALETTE[index % PALETTE.length] }} />
      ))}
    </div>
  );
}

export function AllocationDonut({ slices }: { slices: Slice[] }) {
  const items = group(slices);
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const lengths = items.map((item) => (item.weight / 100) * circumference);
  return (
    <div className="flex items-center gap-5">
      <svg viewBox="0 0 110 110" className="size-32 shrink-0 -rotate-90" role="img" aria-label="종목별 비중 도넛 차트">
        <circle cx="55" cy="55" r={radius} fill="none" stroke="var(--muted)" strokeWidth="16" />
        {items.map((item, index) => {
          const length = lengths[index];
          const offset = lengths.slice(0, index).reduce((sum, v) => sum + v, 0);
          const circle = (
            <circle
              key={item.label}
              cx="55"
              cy="55"
              r={radius}
              fill="none"
              stroke={PALETTE[index % PALETTE.length]}
              strokeWidth="16"
              strokeDasharray={`${Math.max(length - 1, 0)} ${circumference}`}
              strokeDashoffset={-offset}
            />
          );
          return circle;
        })}
      </svg>
      <ul className="min-w-0 flex-1 space-y-1.5 text-sm">
        {items.map((item, index) => (
          <li key={item.label} className="flex items-center gap-2">
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: PALETTE[index % PALETTE.length] }} />
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            <span className="tabular-nums text-muted-foreground">{fmtNum(item.weight, 1)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
