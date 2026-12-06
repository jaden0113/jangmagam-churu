type Props = {
  values: number[];
  ma20?: (number | null)[];
  lines?: { value: number; label: string; className: string }[];
  up: boolean;
};

/** 최근 60거래일 종가 선 + 20일선(점선) + 진입·목표·손절 가로선. */
export function Spark({ values, ma20, lines = [], up }: Props) {
  if (values.length < 2) return null;
  const w = 320;
  const h = 78;
  const pad = 4;
  const extra = lines.map((l) => l.value).filter((v) => Number.isFinite(v));
  const all = [...values, ...(ma20?.filter((v): v is number => v !== null) ?? [])];
  let lo = Math.min(...all);
  let hi = Math.max(...all);
  // 선이 범위를 너무 벗어나면 그리지 않는다(스케일이 납작해지지 않도록)
  const span = hi - lo || 1;
  const visible = lines.filter((l) => l.value >= lo - span * 0.6 && l.value <= hi + span * 0.6);
  for (const l of visible) {
    lo = Math.min(lo, l.value);
    hi = Math.max(hi, l.value);
  }
  void extra;
  const y = (v: number) => pad + (1 - (v - lo) / (hi - lo || 1)) * (h - pad * 2);
  const x = (i: number) => pad + (i / (values.length - 1)) * (w - pad * 2);
  const path = values.map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const maPath = ma20
    ?.map((v, i) => (v === null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`))
    .filter((p): p is string => p !== null)
    .map((p, i) => `${i === 0 ? "M" : "L"}${p}`)
    .join(" ");
  const color = up ? "var(--up)" : "var(--down)";
  return (
    <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="최근 60거래일 가격 흐름" className="h-[78px] w-full">
      {visible.map((l) => (
        <g key={l.label}>
          <line x1={pad} x2={w - pad} y1={y(l.value)} y2={y(l.value)} strokeWidth="1" strokeDasharray="3 3" className={l.className} stroke="currentColor" />
          <text x={w - pad} y={y(l.value) - 2} textAnchor="end" fontSize="9" className={l.className} fill="currentColor">
            {l.label}
          </text>
        </g>
      ))}
      {maPath ? <path d={maPath} fill="none" stroke="var(--gold)" strokeWidth="1.2" strokeDasharray="4 3" opacity="0.9" /> : null}
      <path d={path} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
