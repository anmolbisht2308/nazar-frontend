/** Tiny line of today's closes. Colour follows the day's direction. */
export function Spark({ data, up, w = 64, h = 22 }: { data: number[]; up: boolean; w?: number; h?: number }) {
  if (data.length < 2) return <svg className="spark" width={w} height={h} aria-hidden="true" />;
  const lo = Math.min(...data);
  const hi = Math.max(...data);
  const span = hi - lo || 1;
  const pts = data.map((v, i) => `${((i / (data.length - 1)) * (w - 2) + 1).toFixed(1)},${(h - 2 - ((v - lo) / span) * (h - 4)).toFixed(1)}`).join(" ");
  return (
    <svg className={`spark ${up ? "up" : "down"}`} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline points={pts} fill="none" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** 0-100 strength as a short bar in the bias colour. */
export function Meter({ value, bias }: { value: number; bias: "bullish" | "bearish" | "choppy" }) {
  return (
    <span className={`meter ${bias}`} title={`Strength ${value}/100`}>
      <span className="meter-fill" style={{ width: `${Math.max(4, value)}%` }} />
      <span className="meter-num">{value}</span>
    </span>
  );
}
