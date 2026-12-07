import { useEffect, useRef, useState } from "react";
import type { BoardRow, MarketStatus } from "./types.ts";
import { pct, price } from "./format.ts";

const reduced = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Exchange-style tick: returns "tick-up" or "tick-down" for a moment after the value rises or
 * falls, so the cell can flash like a quote screen. Nothing on the first render.
 */
export function useTick(value: number | null | undefined, ms = 900): "" | "tick-up" | "tick-down" {
  const prev = useRef(value);
  const [tick, setTick] = useState<"" | "tick-up" | "tick-down">("");
  useEffect(() => {
    const before = prev.current;
    prev.current = value;
    if (before == null || value == null || before === value) return;
    setTick(value > before ? "tick-up" : "tick-down");
    const t = setTimeout(() => setTick(""), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return tick;
}

/**
 * A number that rolls to its new value like an odometer instead of jumping.
 * `from0` makes the first render count up from zero (for counts that open a view).
 */
export function Roll({ value, format = (x) => String(Math.round(x)), from0 = false, ms = 650 }: { value: number; format?: (x: number) => string; from0?: boolean; ms?: number }) {
  const [shown, setShown] = useState(() => (from0 && !reduced() ? 0 : value));
  const cur = useRef(shown);
  useEffect(() => {
    const start = cur.current;
    if (start === value || reduced()) {
      cur.current = value;
      setShown(value);
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      const v = start + (value - start) * (1 - Math.pow(1 - k, 3));
      cur.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return <>{format(shown)}</>;
}

/** A price that rolls to each new quote and flashes green or red on the tick. */
export function Price({ value, className = "" }: { value: number | null | undefined; className?: string }) {
  const tick = useTick(value);
  if (value == null) return <span className={className}>–</span>;
  return (
    <span className={`${className} ${tick}`}>
      <Roll value={value} format={price} ms={500} />
    </span>
  );
}

/**
 * The tape: the day's biggest movers crawling across under the header, like the ticker
 * on an exchange floor. Hover to pause, click a symbol to open it.
 */
export function Tape({ rows, market, onSelect }: { rows: BoardRow[]; market: MarketStatus; onSelect: (s: string) => void }) {
  const items = [...rows].sort((a, b) => Math.abs(b.chgPct) - Math.abs(a.chgPct)).slice(0, 40);
  if (!items.length) return null;
  const strip = (copy: number) => (
    <span className="tape-strip" aria-hidden={copy > 0 || undefined}>
      {items.map((r) => (
        <button key={r.symbol} className="tape-item" tabIndex={copy ? -1 : 0} onClick={() => onSelect(r.symbol)}>
          <b>{r.symbol}</b>
          <span>{price(r.ltp)}</span>
          <span className={r.chgPct >= 0 ? "up" : "down"}>
            {r.chgPct >= 0 ? "▲" : "▼"} {pct(r.chgPct)}
          </span>
        </button>
      ))}
    </span>
  );
  return (
    <div className="tape" role="region" aria-label="Biggest movers">
      <span className={`tape-badge ${market.state}`}>{market.state === "open" ? "LIVE" : market.state === "pre-open" ? "PRE-OPEN" : "CLOSE"}</span>
      <div className="tape-window">
        <div className="tape-track" style={{ animationDuration: `${items.length * 1.7}s` }}>
          {strip(0)}
          {strip(1)}
        </div>
      </div>
    </div>
  );
}
