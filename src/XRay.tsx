import type { Analysis } from "./api.ts";
import { dist, pct, price } from "./format.ts";

type Rung = { key: string; label: string; note?: string; price: number; range?: [number, number]; tone: string };

/** Price ladder: every level that matters, top to bottom, with the live price slotted in. */
export function XRay({ a }: { a: Analysis }) {
  const rungs: Rung[] = [];
  // Support / resistance often sit exactly on a liquidity pool: show that once.
  const same = (x: number | null, y: number | undefined) => x != null && y != null && Math.abs(x - y) <= a.atr5 * 0.05;
  if (a.liquidityAbove) rungs.push({ key: "la", label: "Buy-side liquidity", note: a.liquidityAbove.label + (same(a.resistance, a.liquidityAbove.price) ? " · resistance" : ""), price: a.liquidityAbove.price, tone: "liq" });
  if (a.resistance != null && !same(a.resistance, a.liquidityAbove?.price)) rungs.push({ key: "r", label: "Resistance", price: a.resistance, tone: "level" });
  const bear = a.zones.find((z) => z.kind === "bear");
  const bull = a.zones.find((z) => z.kind === "bull");
  if (bear) rungs.push({ key: "bear", label: "Bearish order block", note: bear.tested ? "Retested" : "Untested", price: (bear.top + bear.bottom) / 2, range: [bear.bottom, bear.top], tone: "bear" });
  if (bull) rungs.push({ key: "bull", label: "Bullish order block", note: bull.tested ? "Retested" : "Untested", price: (bull.top + bull.bottom) / 2, range: [bull.bottom, bull.top], tone: "bull" });
  const gapUp = (a.fvgs ?? []).find((g) => g.kind === "bear");
  const gapDn = (a.fvgs ?? []).find((g) => g.kind === "bull");
  if (gapUp) rungs.push({ key: "fvg-up", label: "Bearish FVG", note: gapUp.touched ? "Partly filled" : "Open", price: (gapUp.top + gapUp.bottom) / 2, range: [gapUp.bottom, gapUp.top], tone: "fvg-bear" });
  if (gapDn) rungs.push({ key: "fvg-dn", label: "Bullish FVG", note: gapDn.touched ? "Partly filled" : "Open", price: (gapDn.top + gapDn.bottom) / 2, range: [gapDn.bottom, gapDn.top], tone: "fvg-bull" });
  rungs.push({ key: "vwap", label: "VWAP", price: a.vwap, tone: "vwap" });
  if (a.support != null && !same(a.support, a.liquidityBelow?.price)) rungs.push({ key: "s", label: "Support", price: a.support, tone: "level" });
  if (a.liquidityBelow) rungs.push({ key: "lb", label: "Sell-side liquidity", note: a.liquidityBelow.label + (same(a.support, a.liquidityBelow.price) ? " · support" : ""), price: a.liquidityBelow.price, tone: "liq" });
  rungs.push({ key: "ltp", label: "Price now", price: a.ltp, tone: "ltp" });
  rungs.sort((x, y) => y.price - x.price);

  return (
    <div className="xray">
      <h3 className="h-label">X-ray</h3>
      <ol className="ladder">
        {rungs.map((r, i) => (
          <li key={r.key} className={`rung ${r.tone}`} style={{ ["--i" as string]: i }}>
            <span className="rung-mark" aria-hidden="true" />
            <span className="rung-label">
              {r.label}
              {r.note && <small>{r.note}</small>}
            </span>
            <span className="rung-price">{r.range ? `${price(r.range[0])} – ${price(r.range[1])}` : price(r.price)}</span>
            <span className="rung-dist">{r.key === "ltp" ? "" : dist(r.price, a.ltp)}</span>
          </li>
        ))}
      </ol>
      <h3 className="h-label">Reading</h3>
      <ul className="reading">
        {reading(a).map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ul>
    </div>
  );
}

function reading(a: Analysis): string[] {
  const out: string[] = [];
  const nm = Math.abs(a.normMove);
  out.push(
    `${pct(a.chgPct)} today, ${nm < 0.1 ? "barely moving" : `${nm.toFixed(1)}× its average daily range`}. Price is ${a.ltp >= a.vwap ? "above" : "below"} VWAP and in the ${a.rangePos > 0.66 ? "top" : a.rangePos < 0.33 ? "bottom" : "middle"} third of the day's range.`,
  );
  if (a.bos) out.push(`The last 5-minute break of structure was ${a.bos === "up" ? "upward" : "downward"}.`);
  if (a.ob) {
    const kind = a.ob.kind === "bull" ? "bullish" : "bearish";
    out.push(
      `Nearest ${kind} order block: ${price(a.ob.bottom)} – ${price(a.ob.top)}, left with a ${a.ob.strength.toFixed(1)} ATR move and ${a.ob.tested ? "already retested once" : "not retested yet"}.`,
    );
  }
  const gUp = (a.fvgs ?? []).find((g) => g.kind === "bear");
  const gDn = (a.fvgs ?? []).find((g) => g.kind === "bull");
  if (gDn || gUp) {
    const parts = [
      gDn && `a bullish gap below at ${price(gDn.bottom)} – ${price(gDn.top)}`,
      gUp && `a bearish gap above at ${price(gUp.bottom)} – ${price(gUp.top)}`,
    ].filter(Boolean);
    out.push(`Open fair value gaps (price skipped these, and often comes back to fill them): ${parts.join(" and ")}.`);
  }
  if (a.liquidityAbove) out.push(`Buy-side liquidity (stops above ${a.liquidityAbove.label.toLowerCase()}) rests at ${price(a.liquidityAbove.price)}.`);
  if (a.liquidityBelow) out.push(`Sell-side liquidity (stops below ${a.liquidityBelow.label.toLowerCase()}) rests at ${price(a.liquidityBelow.price)}.`);
  if (a.sweep) out.push(`${a.sweep.label} at ${price(a.sweep.price)}: a possible trap for traders on the ${a.sweep.side === "buy" ? "long" : "short"} side.`);
  out.push(`Volume is ${a.rvol.toFixed(1)}× the usual for this time of day.`);
  if (a.efficiency < 0.2) out.push("The path today is choppy: lots of back-and-forth for little net move.");
  return out;
}
