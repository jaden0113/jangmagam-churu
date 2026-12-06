import type { Quote, SeriesPoint } from "@/lib/types";

function axisLabel(value: number, kind: Quote["kind"]) {
  if (kind === "yield") return value.toFixed(2);
  if (Math.abs(value) >= 1_000_000) return `${Math.round(value / 10_000)}만`;
  if (Math.abs(value) >= 1000) return Math.round(value).toLocaleString("ko-KR");
  return value.toLocaleString("ko-KR", { maximumFractionDigits: 1 });
}

function levelLabel(value: number, kind: Quote["kind"]) {
  if (kind === "yield") return value.toFixed(3);
  if (Math.abs(value) >= 1_000_000) return `${Math.round(value / 10_000)}만`;
  if (Math.abs(value) >= 1000) return Math.round(value).toLocaleString("ko-KR");
  return value.toLocaleString("ko-KR", { maximumFractionDigits: 2 });
}

function niceTicks(lo: number, hi: number, count: number) {
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(Number(v.toPrecision(12)));
  return out.length >= 2 ? out : [lo, hi];
}

const toneClass = (n: number) => (n > 0 ? "text-up" : n < 0 ? "text-down" : "text-muted-foreground");
const arrow = (n: number) => (n > 0 ? "▲" : n < 0 ? "▼" : "―");

export function QuoteChart({ quote, series, provisional = false }: { quote: Quote; series: SeriesPoint[]; provisional?: boolean }) {
  const width = 380;
  const height = 196;
  const left = 56;
  const right = 14;
  const top = 26;
  const bottom = 28;
  if (series.length < 2) {
    return (
      <figure className="rounded-2xl border border-border bg-card p-4 text-sm text-muted-foreground">
        {quote.name} 차트를 그릴 거래일이 부족합니다.
      </figure>
    );
  }
  const values = series.map((point) => point.close);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || Math.abs(max) * 0.02 || 1;
  const yMin = min - span * 0.14;
  const yMax = max + span * 0.18;
  const innerW = width - left - right;
  const innerH = height - top - bottom;
  const yOf = (v: number) => top + (1 - (v - yMin) / (yMax - yMin)) * innerH;
  const coords = series.map((point, index) => ({
    x: left + (index / (series.length - 1)) * innerW,
    y: yOf(point.close),
    point,
  }));
  const line = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const last = coords[coords.length - 1];
  const first = coords[0];
  const area = `${first.x.toFixed(1)},${(top + innerH).toFixed(1)} ${line} ${last.x.toFixed(1)},${(top + innerH).toFixed(1)}`;
  const ticks = niceTicks(yMin, yMax, 3);
  const hi = coords.reduce((a, b) => (b.point.close > a.point.close ? b : a));
  const lo = coords.reduce((a, b) => (b.point.close < a.point.close ? b : a));
  const xLabels = [first, coords[Math.floor(coords.length / 2)], last];
  const monthPct = first.point.close ? ((last.point.close - first.point.close) / first.point.close) * 100 : 0;
  const monthBp = (last.point.close - first.point.close) * 100;
  const isYield = quote.kind === "yield";
  const monthValue = isYield ? monthBp : monthPct;
  const monthText = isYield ? `${Math.abs(monthBp).toFixed(1)}bp` : `${Math.abs(monthPct).toFixed(2)}%`;
  const dayValue = isYield ? quote.change : quote.changePct;
  const dayText = quote.changePctText.replace(/^[+-]/, "");
  const anchor = (c: { x: number }) => (c.x < left + innerW * 0.2 ? "start" : c.x > left + innerW * 0.8 ? "end" : "middle");
  const markers = [
    { c: hi, label: `고 ${levelLabel(hi.point.close, quote.kind)}`, dy: -8 },
    { c: lo, label: `저 ${levelLabel(lo.point.close, quote.kind)}`, dy: 18 },
  ].filter((m) => m.c !== last);

  return (
    <figure className="rounded-2xl border border-border bg-card px-3 pb-2 pt-3">
      <figcaption className="mb-1 flex items-start justify-between gap-3">
        <div>
          <p className="text-base font-semibold leading-tight">{quote.name}{provisional ? <span className="ml-1.5 text-[11px] font-semibold text-gold">잠정</span> : null}</p>
          <p className={`mt-1 text-[0.8125rem] font-semibold tabular-nums ${toneClass(monthValue)}`}>
            <span className="font-normal text-muted-foreground">한 달 </span>
            {arrow(monthValue)}
            {monthText}
          </p>
        </div>
        <div className="text-right">
          <p className="text-lg font-bold leading-tight tabular-nums">{quote.closeText}</p>
          <p className={`mt-1 text-[0.8125rem] font-semibold tabular-nums ${toneClass(dayValue)}`}>
            <span className="font-normal text-muted-foreground">전일 </span>
            {arrow(dayValue)}
            {dayText}
          </p>
        </div>
      </figcaption>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${quote.name} 한 달 종가 추이`} className="h-auto w-full">
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={left} x2={width - right} y1={yOf(tick)} y2={yOf(tick)} stroke="var(--border)" strokeWidth="1" />
            <text x={left - 8} y={yOf(tick) + 4.5} textAnchor="end" fill="var(--muted-foreground)" fontSize="13">
              {axisLabel(tick, quote.kind)}
            </text>
          </g>
        ))}
        <polygon points={area} fill="var(--foreground)" opacity="0.07" />
        <polyline points={line} fill="none" stroke="var(--foreground)" strokeOpacity="0.85" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
        {markers.map(({ c, label, dy }) => (
          <g key={label}>
            <circle cx={c.x} cy={c.y} r="3.6" fill="var(--card)" stroke="var(--muted-foreground)" strokeWidth="1.8" />
            <text x={c.x} y={c.y + dy} textAnchor={anchor(c)} fill="var(--muted-foreground)" fontSize="12.5">
              {label}
            </text>
          </g>
        ))}
        <circle cx={last.x} cy={last.y} r="5.5" fill={dayValue > 0 ? "var(--up)" : dayValue < 0 ? "var(--down)" : "var(--muted-foreground)"} stroke="var(--card)" strokeWidth="2" />
        {xLabels.map((c, i) => (
          <text key={c.point.date} x={c.x} y={height - 7} textAnchor={i === 0 ? "start" : i === 2 ? "end" : "middle"} fill="var(--muted-foreground)" fontSize="13">
            {`${c.point.date.slice(5, 7)}/${c.point.date.slice(8, 10)}`}
          </text>
        ))}
      </svg>
    </figure>
  );
}
