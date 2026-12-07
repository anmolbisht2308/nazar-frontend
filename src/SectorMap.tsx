import { useEffect, useMemo, useRef, useState } from "react";
import { getJSON, type Board } from "./api.ts";
import { industryShort, pct } from "./format.ts";

type Returns = [number | null, number | null, number | null, number | null];
type SectorData = {
  updatedAt: number;
  windows: string[];
  nifty: { r: Returns; d30: number | null };
  stocks: { s: string; ind: string; r: Returns; d30: number | null }[];
};
type FlowData = { updatedAt: number; open: number; step: number; nifty: number[]; stocks: { s: string; p: number[] }[] };
type Quadrant = "leading" | "weakening" | "lagging" | "improving";
type Row = {
  ind: string;
  count: number;
  median: number; // the sector's middle stock, this window (%)
  rel: number; // median minus Nifty (percentage points)
  mom: number; // pace: lead over Nifty on the next shorter window (1D: change over the last 30 minutes)
  beat: number; // stocks beating Nifty
  rank: number;
  move: number; // 1D: places gained in the ranking over the last 30 minutes
  quad: Quadrant;
  stocks: { s: string; r: number }[];
  spark: number[] | null; // 1D: the middle stock's path through the day
  trail: { rel: number; mom: number }[]; // 1D: where the bubble was over the last two hours
};
type Placed = { r: Row; tx: number; ty: number; x: number; y: number; rad: number; label: { x: number; y: number; anchor: "start" | "end" | "middle" } | null };

const WINDOWS = ["1D", "1W", "1M", "3M"] as const;
type Win = (typeof WINDOWS)[number];
const WINDOW_NAME: Record<Win, string> = { "1D": "today", "1W": "this week", "1M": "this month", "3M": "in 3 months" };
const PACE: Record<Win, { axis: string; note: string }> = {
  "1D": { axis: "Pace · last 30 min", note: "Pace on 1D is the change in lead over the last 30 minutes, so a strong day can read as weakening if it cooled off late." },
  "1W": { axis: "Pace · lead today", note: "Pace on 1W is the sector's lead over Nifty today." },
  "1M": { axis: "Pace · lead this week", note: "Pace on 1M is the sector's lead over Nifty this week." },
  "3M": { axis: "Pace · lead this month", note: "Pace on 3M is the sector's lead over Nifty this month." },
};
const QUAD: Record<Quadrant, { label: string; note: string }> = {
  leading: { label: "Leading", note: "ahead of Nifty and pulling further ahead" },
  weakening: { label: "Weakening", note: "ahead of Nifty but losing pace" },
  lagging: { label: "Lagging", note: "behind Nifty and falling further back" },
  improving: { label: "Improving", note: "behind Nifty but catching up" },
};
const FEW = 3; // fewer F&O stocks than this: one stock is not a sector trend
const LAG = 6; // 6 five-minute points = 30 minutes
const TRAIL = 12; // trails cover the last hour, a point every 15 minutes

const median = (xs: number[]) => {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return NaN;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};
const num = (x: number | null | undefined) => (x == null ? NaN : x);
const quadOf = (rel: number, mom: number): Quadrant => (rel >= 0 ? (mom >= 0 ? "leading" : "weakening") : mom >= 0 ? "improving" : "lagging");
const pts = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)} pts`;
const signed = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)}`;
const hhmm = (t: number) => new Date((t + 19800) * 1000).toISOString().slice(11, 16);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
function niceStep(span: number) {
  for (const s of [0.1, 0.25, 0.5, 1, 2, 5, 10]) if (span / s <= 7) return s;
  return 20;
}

/** Axis range that holds the typical sectors comfortably and pins far outliers to the edge. */
function extent(vals: number[], floor: number): [number, number] {
  const s = vals.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return [-floor, floor];
  const q = (p: number) => s[Math.round(p * (s.length - 1))];
  const span = Math.max(q(0.85) - q(0.15), floor);
  let lo = Math.min(0, Math.max(s[0], q(0.15) - span * 1.1));
  let hi = Math.max(0, Math.min(s[s.length - 1], q(0.85) + span * 1.1));
  if (hi - lo < floor * 2) (lo -= floor), (hi += floor);
  const pad = (hi - lo) * 0.1;
  return [lo - pad, hi + pad];
}

/**
 * Sector map: a rotation chart. Across: how far each sector's middle stock is ahead of or behind
 * Nifty over the window. Up and down: its pace, whether that lead is growing. Bubbles are pushed
 * apart so none hide another (a thin line points back to the exact spot), trails show where each
 * sector came from, and on 1D the whole day can be replayed.
 */
export function SectorMap({ board, onSelect, onShowBoard }: { board: Board; onSelect: (s: string) => void; onShowBoard: (ind: string) => void }) {
  const [data, setData] = useState<SectorData | null>(null);
  const [flow, setFlow] = useState<FlowData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [w, setW] = useState<Win>("1D");
  const [pick, setPick] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [trails, setTrails] = useState(false); // all trails; the hovered or picked sector always shows its own
  const [replay, setReplay] = useState<number | null>(null); // flow point shown, null = live
  const [playing, setPlaying] = useState(false);
  const [entered, setEntered] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ W: 760, H: 480 });

  useEffect(() => {
    const ctrl = new AbortController();
    getJSON<SectorData>("/api/sectors", ctrl.signal)
      .then((d) => (setData(d), setErr(null)))
      .catch((e) => (e as Error).name !== "AbortError" && setErr((e as Error).message));
    getJSON<FlowData>("/api/flow", ctrl.signal)
      .then(setFlow)
      .catch(() => {});
    return () => ctrl.abort();
  }, [board.updatedAt]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ W: el.clientWidth, H: Math.round(clamp(el.clientWidth * 0.6, 340, 600)) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!data || entered) return;
    const t = setTimeout(() => setEntered(true), 80);
    return () => clearTimeout(t);
  }, [data, entered]);

  /* ── 1D series from today's paths: each sector's middle stock, lead and breadth at every 5 minutes ── */
  const series = useMemo(() => {
    if (!data || !flow || flow.nifty.length < LAG + 2) return null;
    const paths = new Map(flow.stocks.map((s) => [s.s, s.p]));
    const groups = new Map<string, number[][]>();
    for (const s of data.stocks) {
      const p = paths.get(s.s);
      if (p) groups.set(s.ind, [...(groups.get(s.ind) ?? []), p]);
    }
    const n = flow.nifty.length;
    const out = new Map<string, { med: number[]; rel: number[]; beat: number[] }>();
    for (const [ind, ps] of groups) {
      const med: number[] = [];
      const rel: number[] = [];
      const beat: number[] = [];
      for (let k = 0; k < n; k++) {
        const v = ps.map((p) => p[Math.min(k, p.length - 1)]);
        const m = median(v);
        med.push(m);
        rel.push(m - flow.nifty[k]);
        beat.push(v.filter((x) => x > flow.nifty[k]).length);
      }
      out.set(ind, { med, rel, beat });
    }
    return { n, by: out };
  }, [data, flow]);

  const is1D = w === "1D";
  const canReplay = is1D && !!series;
  const kNow = canReplay ? (replay ?? series!.n - 1) : 0;
  const replaying = canReplay && replay != null;

  // Play: step through the day, one 5-minute point every 140 ms.
  useEffect(() => {
    if (!playing || !series) return;
    const t = setInterval(() => {
      setReplay((k) => {
        const next = (k ?? LAG) + 1;
        if (next >= series.n - 1) {
          setPlaying(false);
          return null;
        }
        return next;
      });
    }, 140);
    return () => clearInterval(t);
  }, [playing, series]);
  useEffect(() => {
    if (!is1D) (setPlaying(false), setReplay(null));
  }, [is1D]);

  const wi = WINDOWS.indexOf(w);
  const niftyR = replaying ? flow!.nifty[kNow] : num(data?.nifty.r[wi]);

  /* ── Rows for the window (or the replayed moment) ─────────────────── */
  const rows = useMemo<Row[]>(() => {
    if (!data) return [];
    const g = new Map<string, SectorData["stocks"]>();
    for (const s of data.stocks) g.set(s.ind, [...(g.get(s.ind) ?? []), s]);
    const n = data.nifty;
    const paths = flow ? new Map(flow.stocks.map((s) => [s.s, s.p])) : null;
    const out: Row[] = [...g.entries()].map(([ind, ss]) => {
      const sr = series?.by.get(ind);
      let med: number, rel: number, mom: number, beat: number;
      let stocks: Row["stocks"];
      if (replaying && sr) {
        med = sr.med[kNow];
        rel = sr.rel[kNow];
        mom = kNow >= LAG ? rel - sr.rel[kNow - LAG] : 0;
        beat = sr.beat[kNow];
        stocks = ss.map((s) => ({ s: s.s, r: paths?.get(s.s)?.[kNow] ?? NaN })).sort((a, b) => b.r - a.r);
      } else {
        med = median(ss.map((s) => num(s.r[wi])));
        rel = med - num(n.r[wi]);
        if (wi === 0) {
          const then = median(ss.map((s) => num(s.d30))) - num(n.d30);
          mom = Number.isFinite(then) ? rel - then : 0;
        } else {
          mom = median(ss.map((s) => num(s.r[wi - 1]))) - num(n.r[wi - 1]);
        }
        beat = ss.filter((s) => num(s.r[wi]) > num(n.r[wi])).length;
        stocks = ss.map((s) => ({ s: s.s, r: num(s.r[wi]) })).sort((a, b) => b.r - a.r);
      }
      const trail: Row["trail"] = [];
      if (is1D && sr) {
        // Smoothed over three points (15 minutes) so the tail shows direction, not every wiggle.
        const sm = (k: number) => {
          const ks = [k - 1, k, k + 1].filter((j) => j >= LAG && j <= kNow);
          return {
            rel: ks.reduce((a, j) => a + sr.rel[j], 0) / ks.length,
            mom: ks.reduce((a, j) => a + (sr.rel[j] - sr.rel[j - LAG]), 0) / ks.length,
          };
        };
        for (let k = Math.max(LAG + 1, kNow - TRAIL); k < kNow; k += 3) trail.push(sm(k));
        trail.push({ rel, mom });
      }
      return {
        ind, count: ss.length, median: med, rel, mom, beat, rank: 0, move: 0, quad: quadOf(rel, mom), stocks,
        spark: is1D && sr ? sr.med.slice(0, kNow + 1) : null,
        trail,
      };
    });
    out.sort((a, b) => b.median - a.median).forEach((r, i) => (r.rank = i + 1));
    if (is1D) {
      // Places gained over the last 30 minutes.
      const before = out
        .map((r) => {
          const sr = series?.by.get(r.ind);
          const ss = g.get(r.ind)!;
          return { ind: r.ind, m: sr && kNow >= LAG ? sr.med[kNow - LAG] : median(ss.map((s) => num(s.d30))) };
        })
        .filter((x) => Number.isFinite(x.m))
        .sort((a, b) => b.m - a.m);
      const was = new Map(before.map((x, i) => [x.ind, i + 1]));
      for (const r of out) r.move = was.has(r.ind) ? was.get(r.ind)! - r.rank : 0;
    }
    return out.filter((r) => Number.isFinite(r.median));
  }, [data, flow, series, wi, is1D, kNow, replaying]);

  /* ── Scales: stable for the whole day on 1D so a replay doesn't jump ── */
  // Live: fit what is on screen (bubbles and their trails). Replay: fit the whole day once, so the
  // axes hold still while the bubbles move.
  const liveDom = useMemo(() => {
    const xs = rows.flatMap((r) => [r.rel, ...(trails ? r.trail.map((t) => t.rel) : [])]);
    const ys = rows.flatMap((r) => [r.mom, ...(trails ? r.trail.map((t) => t.mom) : [])]);
    return { x: extent(xs, 0.3), y: extent(ys, 0.15) };
  }, [rows, trails]);
  const dayDom = useMemo(() => {
    if (!series) return null;
    const xs: number[] = [];
    const ys: number[] = [];
    for (const { rel } of series.by.values())
      for (let k = LAG; k < series.n; k += 2) {
        xs.push(rel[k]);
        ys.push(rel[k] - rel[k - LAG]);
      }
    return { x: extent(xs, 0.3), y: extent(ys, 0.15) };
  }, [series]);
  const dom = (replaying || playing) && dayDom ? dayDom : liveDom;

  const mobile = size.W < 560;
  const pad = { l: mobile ? 34 : 46, r: 14, t: 30, b: 40 };
  const X = (v: number) => pad.l + ((clamp(v, dom.x[0], dom.x[1]) - dom.x[0]) / (dom.x[1] - dom.x[0])) * (size.W - pad.l - pad.r);
  const Y = (v: number) => pad.t + ((dom.y[1] - clamp(v, dom.y[0], dom.y[1])) / (dom.y[1] - dom.y[0])) * (size.H - pad.t - pad.b);
  const R = (n: number) => (mobile ? 4.5 : 5.5) + Math.sqrt(n) * (mobile ? 2.2 : 2.8);
  const x0 = X(0);
  const y0 = Y(0);

  /* ── Layout: push overlapping bubbles apart, then place labels where they fit ── */
  const placed = useMemo<Placed[]>(() => {
    const ps = rows.map((r) => {
      const tx = X(r.rel);
      const ty = Y(r.mom);
      return { r, tx, ty, x: tx, y: ty, rad: R(r.count), label: null as Placed["label"] };
    });
    for (let it = 0; it < 80; it++) {
      for (let i = 0; i < ps.length; i++)
        for (let j = i + 1; j < ps.length; j++) {
          const a = ps[i];
          const b = ps[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let d = Math.hypot(dx, dy);
          const min = a.rad + b.rad + 3;
          if (d >= min) continue;
          if (d < 0.01) (dx = 1), (dy = 0.3), (d = 1.04);
          const push = (min - d) / 2;
          const ux = dx / d;
          const uy = dy / d;
          a.x -= ux * push;
          a.y -= uy * push;
          b.x += ux * push;
          b.y += uy * push;
        }
      for (const p of ps) {
        p.x += (p.tx - p.x) * 0.04;
        p.y += (p.ty - p.y) * 0.04;
        p.x = clamp(p.x, pad.l + p.rad, size.W - pad.r - p.rad);
        p.y = clamp(p.y, pad.t + p.rad, size.H - pad.b - p.rad);
      }
    }
    // Labels: try right, left, above, below; skip if all collide (the hover card still names it).
    const boxes = ps.map((p) => ({ x: p.x - p.rad, y: p.y - p.rad, w: p.rad * 2, h: p.rad * 2 }));
    boxes.push({ x: x0 - 34, y: y0 - 11, w: 68, h: 22 }); // the Nifty pill
    // The four corner names.
    boxes.push({ x: pad.l, y: pad.t, w: 96, h: 26 }, { x: size.W - pad.r - 90, y: pad.t, w: 90, h: 26 });
    boxes.push({ x: pad.l, y: size.H - pad.b - 24, w: 84, h: 24 }, { x: size.W - pad.r - 100, y: size.H - pad.b - 24, w: 100, h: 24 });
    const hit = (b: { x: number; y: number; w: number; h: number }) =>
      b.x < pad.l || b.x + b.w > size.W - pad.r || b.y < pad.t - 4 || b.y + b.h > size.H - pad.b + 4 || boxes.some((o) => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y);
    for (const p of [...ps].sort((a, b) => b.r.count - a.r.count)) {
      const wl = Math.max(industryShort(p.r.ind).length * 6.3, 56) + 2;
      const hl = 25;
      const cands: [{ x: number; y: number; w: number; h: number }, NonNullable<Placed["label"]>][] = [
        [{ x: p.x + p.rad + 4, y: p.y - 12, w: wl, h: hl }, { x: p.x + p.rad + 5, y: p.y - 1, anchor: "start" }],
        [{ x: p.x - p.rad - 4 - wl, y: p.y - 12, w: wl, h: hl }, { x: p.x - p.rad - 5, y: p.y - 1, anchor: "end" }],
        [{ x: p.x - wl / 2, y: p.y - p.rad - 3 - hl, w: wl, h: hl }, { x: p.x, y: p.y - p.rad - 16, anchor: "middle" }],
        [{ x: p.x - wl / 2, y: p.y + p.rad + 3, w: wl, h: hl }, { x: p.x, y: p.y + p.rad + 14, anchor: "middle" }],
      ];
      for (const [b, l] of cands)
        if (!hit(b)) {
          boxes.push(b);
          p.label = l;
          break;
        }
    }
    return ps;
    // X, Y, R are pure functions of these inputs.
  }, [rows, dom, size.W, size.H, mobile]);

  const active = hover ?? pick;
  const sel = rows.find((r) => r.ind === pick) ?? null;
  const hov = placed.find((p) => p.r.ind === hover) ?? null;
  const niftyAt = rows.findIndex((r) => r.median < niftyR);
  const xStep = niceStep(dom.x[1] - dom.x[0]);
  const yStep = niceStep(dom.y[1] - dom.y[0]);
  const ticks = (lo: number, hi: number, s: number) => {
    const out: number[] = [];
    for (let v = Math.ceil(lo / s) * s; v <= hi + 1e-9; v += s) out.push(+v.toFixed(4));
    return out;
  };

  // One-line read of the window.
  const summary = useMemo(() => {
    const solid = rows.filter((r) => r.count >= FEW);
    if (!solid.length) return null;
    const top = solid[0];
    const low = solid[solid.length - 1];
    const ahead = rows.filter((r) => r.rel > 0).length;
    const count = (q: Quadrant) => rows.filter((r) => r.quad === q).length;
    return { top, low, ahead, leading: count("leading"), improving: count("improving"), weakening: count("weakening"), lagging: count("lagging") };
  }, [rows]);

  const scrubTime = replaying && flow ? hhmm(flow.open + kNow * flow.step) : null;

  return (
    <section className="smap" aria-label="Sector map">
      <header className="smap-head">
        <div className="smap-intro">
          <h2 className="smap-title">
            Sector rotation <span className="smap-when">{scrubTime ? `replay · ${scrubTime} IST` : WINDOW_NAME[w]}</span>
          </h2>
          {summary ? (
            <p className="smap-summary">
              <b>{industryShort(summary.top.ind)}</b> leads at <span className={summary.top.median >= 0 ? "up" : "down"}>{pct(summary.top.median)}</span> ({summary.top.beat} of {summary.top.count} beat Nifty).{" "}
              <b>{industryShort(summary.low.ind)}</b> is weakest at <span className={summary.low.median >= 0 ? "up" : "down"}>{pct(summary.low.median)}</span>. {summary.ahead} of {rows.length} sectors are ahead of Nifty.
            </p>
          ) : (
            <p className="muted small">{err ?? "Working out sector returns…"}</p>
          )}
          {summary && (
            <ul className="smap-counts" aria-label="Sectors per corner">
              {(["leading", "improving", "weakening", "lagging"] as Quadrant[]).map((q) => (
                <li key={q} className={q}>
                  <i /> {summary[q]} {QUAD[q].label.toLowerCase()}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="smap-controls">
          <span className="smap-nifty">
            Nifty {scrubTime ? `at ${scrubTime}` : WINDOW_NAME[w]} <b className={niftyR >= 0 ? "up" : "down"}>{Number.isFinite(niftyR) ? pct(niftyR) : "–"}</b>
          </span>
          <div className="seg" role="group" aria-label="Window">
            {WINDOWS.map((x) => (
              <button key={x} className={x === w ? "on" : ""} onClick={() => setW(x)}>
                {x}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="smap-body">
        <div className="smap-chart">
          <div className="smap-plot" ref={box} onPointerLeave={() => setHover(null)}>
            {!data && <p className="smap-wait">{err ?? "Working out sector returns…"}</p>}
            <svg width={size.W} height={size.H} role="img" aria-label={`Sector rotation ${WINDOW_NAME[w]}`}>
              <defs>
                <radialGradient id="sg-leading"><stop offset="0%" stopColor="var(--bull)" stopOpacity="0.55" /><stop offset="100%" stopColor="var(--bull)" stopOpacity="0.12" /></radialGradient>
                <radialGradient id="sg-weakening"><stop offset="0%" stopColor="var(--liq)" stopOpacity="0.55" /><stop offset="100%" stopColor="var(--liq)" stopOpacity="0.12" /></radialGradient>
                <radialGradient id="sg-lagging"><stop offset="0%" stopColor="var(--bear)" stopOpacity="0.55" /><stop offset="100%" stopColor="var(--bear)" stopOpacity="0.12" /></radialGradient>
                <radialGradient id="sg-improving"><stop offset="0%" stopColor="var(--vwap)" stopOpacity="0.55" /><stop offset="100%" stopColor="var(--vwap)" stopOpacity="0.12" /></radialGradient>
              </defs>

              {/* Corners, tinted toward the outside so the middle stays calm */}
              <rect className="smap-q leading" x={x0} y={pad.t} width={size.W - pad.r - x0} height={y0 - pad.t} />
              <rect className="smap-q weakening" x={x0} y={y0} width={size.W - pad.r - x0} height={size.H - pad.b - y0} />
              <rect className="smap-q lagging" x={pad.l} y={y0} width={x0 - pad.l} height={size.H - pad.b - y0} />
              <rect className="smap-q improving" x={pad.l} y={pad.t} width={x0 - pad.l} height={y0 - pad.t} />
              <text className="smap-qlabel improving" x={pad.l + 10} y={pad.t + 18}>Improving</text>
              <text className="smap-qlabel leading" x={size.W - pad.r - 10} y={pad.t + 18} textAnchor="end">Leading</text>
              <text className="smap-qlabel lagging" x={pad.l + 10} y={size.H - pad.b - 10}>Lagging</text>
              <text className="smap-qlabel weakening" x={size.W - pad.r - 10} y={size.H - pad.b - 10} textAnchor="end">Weakening</text>

              {/* Grid and tick labels, in points against Nifty */}
              {ticks(dom.x[0], dom.x[1], xStep).map((v) => (
                <g key={`x${v}`}>
                  <line className={v === 0 ? "smap-axis" : "smap-grid"} x1={X(v)} x2={X(v)} y1={pad.t} y2={size.H - pad.b} />
                  <text className="smap-tick" x={X(v)} y={size.H - pad.b + 14} textAnchor="middle">{v > 0 ? `+${v}` : v}</text>
                </g>
              ))}
              {ticks(dom.y[0], dom.y[1], yStep).map((v) => (
                <g key={`y${v}`}>
                  <line className={v === 0 ? "smap-axis" : "smap-grid"} x1={pad.l} x2={size.W - pad.r} y1={Y(v)} y2={Y(v)} />
                  <text className="smap-tick" x={pad.l - 6} y={Y(v) + 3.5} textAnchor="end">{v > 0 ? `+${v}` : v}</text>
                </g>
              ))}
              <text className="smap-axtitle" x={size.W - pad.r} y={size.H - 6} textAnchor="end">Lead over Nifty, pts →</text>
              <text className="smap-axtitle" x={pad.l} y={pad.t - 12}>↑ {PACE[w].axis}</text>

              {/* Trails: where each sector was over the last two hours */}
              {is1D &&
                placed.map(({ r, x, y }) => {
                  if (r.trail.length < 2 || !(trails || active === r.ind)) return null;
                  const pts2 = r.trail.slice(0, -1).map((t) => [X(t.rel), Y(t.mom)]);
                  pts2.push([x, y]);
                  const on = !active || active === r.ind;
                  return (
                    <g key={`t-${r.ind}`} className={`smap-trail ${r.quad} ${on ? "" : "dim"} ${active === r.ind ? "hot" : ""}`}>
                      <polyline points={pts2.map((p) => p.join(",")).join(" ")} />
                      {pts2.slice(0, -1).map((p, i) => (
                        <circle key={i} cx={p[0]} cy={p[1]} r={1.6 + (i / pts2.length) * 1.4} style={{ opacity: 0.25 + (i / pts2.length) * 0.6 }} />
                      ))}
                    </g>
                  );
                })}

              {/* Nifty at the crosshair */}
              <g className="smap-origin" transform={`translate(${x0},${y0})`}>
                <circle r="4" />
                <rect x="-30" y="-24" width="60" height="16" rx="8" />
                <text y="-12.5" textAnchor="middle">NIFTY</text>
              </g>

              {/* Leader lines where a bubble had to move off its exact spot */}
              {placed.map(({ r, tx, ty, x, y }) =>
                Math.hypot(x - tx, y - ty) > 5 ? (
                  <g key={`l-${r.ind}`} className="smap-leader">
                    <line x1={tx} y1={ty} x2={x} y2={y} />
                    <circle cx={tx} cy={ty} r="1.8" />
                  </g>
                ) : null,
              )}

              {/* Sectors */}
              {placed.map(({ r, x, y, rad, label }) => {
                const on = !active || active === r.ind;
                const few = r.count < FEW;
                return (
                  <g
                    key={r.ind}
                    className={`smap-bubble ${r.quad} ${on ? "" : "dim"} ${active === r.ind ? "hot" : ""} ${few ? "few" : ""} ${playing ? "fast" : ""}`}
                    style={{ transform: entered ? `translate(${x}px, ${y}px)` : `translate(${x0}px, ${y0}px) scale(0.2)`, opacity: entered ? undefined : 0 }}
                    onPointerEnter={() => setHover(r.ind)}
                    onClick={() => setPick(pick === r.ind ? null : r.ind)}
                    role="button"
                    tabIndex={0}
                    onFocus={() => setHover(r.ind)}
                    onBlur={() => setHover(null)}
                    aria-label={`${r.ind}: middle stock ${pct(r.median)}, ${pts(r.rel)} against Nifty, pace ${pts(r.mom)}, ${QUAD[r.quad].label.toLowerCase()}`}
                    onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setPick(pick === r.ind ? null : r.ind)}
                  >
                    <circle className="halo" r={rad + 5} />
                    <circle className="body" r={rad} fill={`url(#sg-${r.quad})`} />
                    {r.rank <= 3 && !few && <text className="smap-rankmark" y="3.5" textAnchor="middle">{r.rank}</text>}
                    {label && (
                      <g transform={`translate(${label.x - x}, ${label.y - y})`}>
                        <text textAnchor={label.anchor} className="smap-name">{industryShort(r.ind)}</text>
                        <text textAnchor={label.anchor} y="12" className={`smap-val ${r.median >= 0 ? "up" : "down"}`}>
                          {pct(r.median)}
                          {few ? ` · ${r.count} stock${r.count > 1 ? "s" : ""}` : ""}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </svg>

            {/* Hover card */}
            {hov && (
              <div
                className={`smap-card ${hov.r.quad}`}
                style={{ left: hov.x > size.W * 0.6 ? hov.x - hov.rad - 252 : hov.x + hov.rad + 12, top: clamp(hov.y - 70, 4, size.H - 190) }}
              >
                <div className="sc-head">
                  <b>{hov.r.ind}</b>
                  <span className={`sc-quad ${hov.r.quad}`}>{QUAD[hov.r.quad].label}</span>
                </div>
                <div className="sc-nums">
                  <div><small>Middle stock</small><b className={hov.r.median >= 0 ? "up" : "down"}>{pct(hov.r.median)}</b></div>
                  <div><small>vs Nifty, pts</small><b className={hov.r.rel >= 0 ? "up" : "down"}>{signed(hov.r.rel)}</b></div>
                  <div><small>Pace, pts</small><b className={hov.r.mom >= 0 ? "up" : "down"}>{signed(hov.r.mom)}</b></div>
                </div>
                <div className="sc-breadth">
                  <span className="sc-bar"><i style={{ width: `${(hov.r.beat / hov.r.count) * 100}%` }} /></span>
                  <small>{hov.r.beat} of {hov.r.count} beat Nifty</small>
                </div>
                {hov.r.spark && hov.r.spark.length > 2 && <Spark data={hov.r.spark} />}
                <ul className="sc-stocks">
                  {hov.r.stocks.slice(0, 3).map((s) => (
                    <li key={s.s}><span>{s.s}</span><b className={s.r >= 0 ? "up" : "down"}>{pct(s.r)}</b></li>
                  ))}
                  {hov.r.stocks.length > 3 && (
                    <li className="sc-low"><span>{hov.r.stocks[hov.r.stocks.length - 1].s}</span><b className={hov.r.stocks[hov.r.stocks.length - 1].r >= 0 ? "up" : "down"}>{pct(hov.r.stocks[hov.r.stocks.length - 1].r)}</b></li>
                  )}
                </ul>
                <p className="sc-hint">{QUAD[hov.r.quad].note}. Click for all {hov.r.count} stocks.</p>
              </div>
            )}
          </div>

          {/* Replay and trails (1D) */}
          <div className="smap-bar">
            {canReplay ? (
              <>
                <button className={`smap-play ${playing ? "on" : ""}`} onClick={() => (playing ? setPlaying(false) : (setReplay((k) => (k == null || k >= series!.n - 2 ? LAG : k)), setPlaying(true)))} aria-label={playing ? "Pause replay" : "Replay today"}>
                  {playing ? "❚❚" : "▶"} <span>{playing ? "Pause" : "Replay today"}</span>
                </button>
                <input
                  className="smap-scrub"
                  type="range"
                  min={LAG}
                  max={series!.n - 1}
                  value={kNow}
                  onChange={(e) => {
                    setPlaying(false);
                    const k = +e.target.value;
                    setReplay(k >= series!.n - 1 ? null : k);
                  }}
                  aria-label="Time of day"
                  style={{ ["--p" as string]: `${((kNow - LAG) / (series!.n - 1 - LAG)) * 100}%` }}
                />
                <span className="smap-time">{scrubTime ?? "Now"}</span>
                {replaying && (
                  <button className="smap-live" onClick={() => (setPlaying(false), setReplay(null))}>
                    Back to now
                  </button>
                )}
                <label className="smap-toggle">
                  <input type="checkbox" checked={trails} onChange={(e) => setTrails(e.target.checked)} /> All trails
                </label>
              </>
            ) : (
              <p className="smap-note">{is1D ? "Replay loads with today's paths…" : `Trails and replay are for 1D. ${PACE[w].note}`}</p>
            )}
          </div>
          {is1D && <p className="smap-note">{PACE[w].note} Faded, dashed bubbles have fewer than {FEW} F&amp;O stocks. A thin line marks a bubble's exact spot when it had to move aside. Hover a sector to see where it came from over the last hour.</p>}
        </div>

        <aside className="smap-side">
          {sel ? (
            <div className="smap-drill">
              <div className="smap-drill-head">
                <button className="smap-back" onClick={() => setPick(null)}>← All sectors</button>
                <button className="smap-link" onClick={() => onShowBoard(sel.ind)}>Open on boards</button>
              </div>
              <h3>{sel.ind}</h3>
              <p className="muted small">
                Middle stock <b className={sel.median >= 0 ? "up" : "down"}>{pct(sel.median)}</b> {scrubTime ? `at ${scrubTime}` : WINDOW_NAME[w]}, {pts(sel.rel)} against Nifty. {sel.beat} of {sel.count} stocks beat Nifty.
              </p>
              <ol className="smap-stocks">
                {sel.stocks.map((s) => {
                  const maxAbs = Math.max(...sel.stocks.map((x) => Math.abs(x.r)), 0.01);
                  return (
                    <li key={s.s}>
                      <button onClick={() => onSelect(s.s)}>
                        <span className="ss-sym">{s.s}</span>
                        <span className="ss-bar"><i className={s.r >= 0 ? "up" : "down"} style={{ width: `${(Math.abs(s.r) / maxAbs) * 100}%` }} /></span>
                        <span className={s.r >= 0 ? "up" : "down"}>{pct(s.r)}</span>
                        <span className={`ss-beat ${s.r > niftyR ? "yes" : ""}`} title={s.r > niftyR ? "Beating Nifty" : "Behind Nifty"}>{s.r > niftyR ? "▲" : "▽"}</span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
          ) : (
            <>
              <h3 className="h-label">Ranked · {scrubTime ? `at ${scrubTime}` : WINDOW_NAME[w]}</h3>
              <ol className={`smap-rank2 ${replaying || playing ? "still" : ""}`} key={w}>
                {rows.map((r, i) => (
                  <li key={r.ind} style={{ ["--i" as string]: Math.min(i, 18) }}>
                    {i === niftyAt && <div className="smap-nifty-row"><span>Nifty 50</span><span>{pct(niftyR)}</span></div>}
                    <button
                      className={`${active === r.ind ? "hot" : ""} ${r.count < FEW ? "few" : ""}`}
                      onPointerEnter={() => setHover(r.ind)}
                      onPointerLeave={() => setHover(null)}
                      onClick={() => setPick(r.ind)}
                      title={r.count < FEW ? `Only ${r.count} F&O stock${r.count > 1 ? "s" : ""}` : `${QUAD[r.quad].label}: ${QUAD[r.quad].note}`}
                    >
                      <span className="rk-rank">{r.rank}</span>
                      <span className={`rk-dot ${r.quad}`} />
                      <span className="rk-name">
                        {industryShort(r.ind)}
                        {r.move !== 0 && <small className={r.move > 0 ? "up" : "down"}>{r.move > 0 ? `▲${r.move}` : `▼${-r.move}`}</small>}
                      </span>
                      {r.spark && r.spark.length > 2 ? <Spark data={r.spark} small /> : <span className="rk-gap" />}
                      <span className={`rk-val ${r.median >= 0 ? "up" : "down"}`}>{pct(r.median)}</span>
                      <span className="rk-breadth" title={`${r.beat} of ${r.count} beat Nifty`}>
                        <span className="rk-bb"><i style={{ width: `${(r.beat / r.count) * 100}%` }} /></span>
                        <small>{r.beat}/{r.count}</small>
                      </span>
                    </button>
                  </li>
                ))}
                {niftyAt === -1 && rows.length > 0 && <li><div className="smap-nifty-row"><span>Nifty 50</span><span>{pct(niftyR)}</span></div></li>}
              </ol>
              <p className="muted small smap-foot">
                Line: the middle stock through the day. Bar: share of the sector's stocks beating Nifty.{is1D ? " ▲▼: places gained or lost in the last 30 minutes." : ""}
              </p>
            </>
          )}
        </aside>
      </div>
    </section>
  );
}

/** The sector's middle stock through the day, with yesterday's close as a faint baseline. */
function Spark({ data, small = false }: { data: number[]; small?: boolean }) {
  const w = small ? 64 : 230;
  const h = small ? 18 : 42;
  const lo = Math.min(0, ...data);
  const hi = Math.max(0, ...data);
  const span = hi - lo || 1;
  const y = (v: number) => h - 1 - ((v - lo) / span) * (h - 2);
  const p = data.map((v, i) => `${((i / Math.max(1, data.length - 1)) * w).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const up = data[data.length - 1] >= 0;
  return (
    <svg className={`smap-spark ${up ? "up" : "down"} ${small ? "small" : ""}`} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <line x1="0" x2={w} y1={y(0)} y2={y(0)} className="zero" />
      <polyline points={`0,${h} ${p} ${w},${h}`} className="area" />
      <polyline points={p} className="line" />
    </svg>
  );
}
