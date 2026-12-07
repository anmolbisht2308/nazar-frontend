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
type Quadrant = "leading" | "weakening" | "lagging" | "improving";
type Row = {
  ind: string;
  count: number;
  median: number; // sector's middle stock, this window
  rel: number; // median minus Nifty, percentage points
  mom: number; // relative strength over the next shorter window (1D: change in the last 30 minutes)
  beat: number; // stocks beating Nifty this window
  rank: number;
  move: number; // 1D only: places gained since 30 minutes ago
  quad: Quadrant;
  stocks: { s: string; r: number }[];
};

const WINDOWS = ["1D", "1W", "1M", "3M"] as const;
const WINDOW_NAME = { "1D": "today", "1W": "this week", "1M": "this month", "3M": "in 3 months" } as const;
/** What "pulling ahead" means on each window: the sector's lead over Nifty on the next shorter one. */
const PACE = {
  "1D": { axis: "↑ gained on Nifty in the last 30 min", note: "Up and down on 1D compares the last 30 minutes only, so a strong day can still read as weakening if it cooled off near the close." },
  "1W": { axis: "↑ also ahead of Nifty today", note: "Up and down on 1W is the sector's lead over Nifty today." },
  "1M": { axis: "↑ also ahead of Nifty this week", note: "Up and down on 1M is the sector's lead over Nifty this week." },
  "3M": { axis: "↑ also ahead of Nifty this month", note: "Up and down on 3M is the sector's lead over Nifty this month." },
} as const;
const FEW = 3; // sectors with fewer F&O stocks than this are shown faded: one stock is not a sector trend

const QUAD: Record<Quadrant, { label: string; note: string }> = {
  leading: { label: "Leading", note: "beating Nifty and still pulling ahead" },
  weakening: { label: "Weakening", note: "beating Nifty but losing pace" },
  lagging: { label: "Lagging", note: "behind Nifty and still falling back" },
  improving: { label: "Improving", note: "behind Nifty but catching up" },
};

const median = (xs: number[]) => {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return NaN;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};
const num = (x: number | null | undefined) => (x == null ? NaN : x);

/**
 * Sector map: each sector as a bubble on a rotation chart. Across: how far its middle stock is
 * ahead of or behind Nifty over the chosen window. Up and down: whether that lead is growing
 * (measured over the next shorter window). The four corners read as leading, weakening, lagging
 * and improving. Beside it, the ranked list; pick a sector to see its stocks.
 */
export function SectorMap({ board, onSelect, onShowBoard }: { board: Board; onSelect: (s: string) => void; onShowBoard: (ind: string) => void }) {
  const [data, setData] = useState<SectorData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [w, setW] = useState<(typeof WINDOWS)[number]>("1D");
  const [pick, setPick] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ W: 640, H: 420 });
  // Bubbles start on the Nifty crosshair and fan out to their places once the data lands.
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    getJSON<SectorData>("/api/sectors", ctrl.signal)
      .then((d) => (setData(d), setErr(null)))
      .catch((e) => (e as Error).name !== "AbortError" && setErr((e as Error).message));
    return () => ctrl.abort();
  }, [board.updatedAt]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ W: el.clientWidth, H: Math.max(320, Math.min(560, el.clientWidth * 0.62)) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!data || entered) return;
    const t = setTimeout(() => setEntered(true), 80);
    return () => clearTimeout(t);
  }, [data, entered]);

  const wi = WINDOWS.indexOf(w);
  const niftyR = num(data?.nifty.r[wi]);

  const rows = useMemo<Row[]>(() => {
    if (!data) return [];
    const g = new Map<string, SectorData["stocks"]>();
    for (const s of data.stocks) g.set(s.ind, [...(g.get(s.ind) ?? []), s]);
    const n = data.nifty;
    const out = [...g.entries()].map(([ind, ss]) => {
      const med = median(ss.map((s) => num(s.r[wi])));
      const rel = med - num(n.r[wi]);
      let mom: number;
      if (wi === 0) {
        const then = median(ss.map((s) => num(s.d30))) - num(n.d30);
        mom = Number.isFinite(then) ? rel - then : 0;
      } else {
        mom = median(ss.map((s) => num(s.r[wi - 1]))) - num(n.r[wi - 1]);
      }
      const quad: Quadrant = rel >= 0 ? (mom >= 0 ? "leading" : "weakening") : mom >= 0 ? "improving" : "lagging";
      return {
        ind,
        count: ss.length,
        median: med,
        rel,
        mom,
        beat: ss.filter((s) => num(s.r[wi]) > num(n.r[wi])).length,
        rank: 0,
        move: 0,
        quad,
        stocks: ss.map((s) => ({ s: s.s, r: num(s.r[wi]) })).sort((a, b) => b.r - a.r),
      };
    });
    out.sort((a, b) => b.median - a.median).forEach((r, i) => (r.rank = i + 1));
    if (wi === 0) {
      const before = [...g.entries()]
        .map(([ind, ss]) => ({ ind, m: median(ss.map((s) => num(s.d30))) }))
        .filter((x) => Number.isFinite(x.m))
        .sort((a, b) => b.m - a.m);
      const was = new Map(before.map((x, i) => [x.ind, i + 1]));
      for (const r of out) r.move = was.has(r.ind) ? was.get(r.ind)! - r.rank : 0;
    }
    return out.filter((r) => Number.isFinite(r.median));
  }, [data, wi]);

  // Scales: symmetric around Nifty on both axes so the four corners stay honest.
  const pad = { l: 16, r: 16, t: 28, b: 34 };
  // A couple of far-out sectors would squash the rest into the middle: scale to the typical spread
  // and pin outliers to the edge (their real numbers are in the list and the tooltip text).
  const spread = (vals: number[], floor: number) => {
    const a = vals.map(Math.abs).sort((x, y) => x - y);
    if (!a.length) return floor;
    const typical = a[Math.floor(a.length * 0.75)] * 2.2;
    return Math.max(floor, Math.min(a[a.length - 1], typical)) * 1.2;
  };
  const xMax = spread(rows.map((r) => r.rel), 0.5);
  const yMax = spread(rows.map((r) => r.mom), 0.25);
  const X = (v: number) => pad.l + ((v + xMax) / (2 * xMax)) * (size.W - pad.l - pad.r);
  const Y = (v: number) => pad.t + ((yMax - v) / (2 * yMax)) * (size.H - pad.t - pad.b);
  const R = (n: number) => 7 + Math.sqrt(n) * 3.4;
  const active = pick ?? hover;

  // Place each bubble, then its label on the right or left, skipping labels that would collide.
  const placed = useMemo(() => {
    const boxes: { x: number; y: number; w: number; h: number }[] = [];
    const hit = (b: { x: number; y: number; w: number; h: number }) => boxes.some((o) => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y);
    return [...rows]
      .sort((a, b) => b.count - a.count)
      .map((r) => {
        const rad = R(r.count);
        const cx = Math.max(pad.l + rad, Math.min(size.W - pad.r - rad, X(Math.max(-xMax, Math.min(xMax, r.rel)))));
        const cy = Math.max(pad.t + rad, Math.min(size.H - pad.b - rad, Y(Math.max(-yMax, Math.min(yMax, r.mom)))));
        const w = Math.max(industryShort(r.ind).length * 6.4, 46) + 4;
        const right = { x: cx + rad + 4, y: cy - 12, w, h: 26 };
        const left = { x: cx - rad - 4 - w, y: cy - 12, w, h: 26 };
        const fitsR = right.x + w < size.W && !hit(right);
        const fitsL = left.x > 0 && !hit(left);
        const side: "r" | "l" | null = fitsR ? "r" : fitsL ? "l" : null;
        if (side) boxes.push(side === "r" ? right : left);
        return { r, cx, cy, rad, side };
      });
    // X and Y change with these inputs only.
  }, [rows, xMax, yMax, size.W, size.H]);
  const sel = rows.find((r) => r.ind === pick) ?? null;
  const niftyAt = rows.findIndex((r) => r.median < niftyR);

  return (
    <section className="smap" aria-label="Sector map">
      <header className="smap-head">
        <div>
          <h2 className="smap-title">Sector map</h2>
          <p className="muted small">
            Which sectors are beating Nifty {WINDOW_NAME[w]}, and whether they are pulling ahead or falling back. Each bubble is a sector's middle stock; size is how many F&amp;O stocks it has.
          </p>
        </div>
        <div className="smap-controls">
          <span className="smap-nifty">
            Nifty {WINDOW_NAME[w]} <b className={niftyR >= 0 ? "up" : "down"}>{Number.isFinite(niftyR) ? pct(niftyR) : "–"}</b>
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
        <div className="smap-chart" ref={box}>
          {!data && <p className="smap-wait">{err ?? "Working out sector returns…"}</p>}
          <svg width={size.W} height={size.H} role="img" aria-label={`Sectors by strength against Nifty ${WINDOW_NAME[w]}`}>
            {/* Quadrants */}
            {(["leading", "weakening", "lagging", "improving"] as Quadrant[]).map((q) => {
              const right = q === "leading" || q === "weakening";
              const top = q === "leading" || q === "improving";
              const x = right ? X(0) : pad.l;
              const y = top ? pad.t : Y(0);
              return (
                <g key={q}>
                  <rect className={`smap-q ${q}`} x={x} y={y} width={right ? size.W - pad.r - X(0) : X(0) - pad.l} height={top ? Y(0) - pad.t : size.H - pad.b - Y(0)} />
                  <text className={`smap-qlabel ${q}`} x={right ? size.W - pad.r - 8 : pad.l + 8} y={top ? pad.t + 16 : size.H - pad.b - 8} textAnchor={right ? "end" : "start"}>
                    {QUAD[q].label}
                  </text>
                </g>
              );
            })}
            <line className="smap-axis" x1={X(0)} x2={X(0)} y1={pad.t} y2={size.H - pad.b} />
            <line className="smap-axis" x1={pad.l} x2={size.W - pad.r} y1={Y(0)} y2={Y(0)} />
            <text className="smap-axlabel" x={X(0) + 6} y={pad.t - 10}>
              {PACE[w].axis}
            </text>
            <text className="smap-axlabel" x={size.W - pad.r} y={size.H - 10} textAnchor="end">
              ahead of Nifty →
            </text>
            <text className="smap-axlabel" x={pad.l} y={size.H - 10}>
              ← behind Nifty
            </text>
            <text className="smap-axlabel nifty" x={X(0) - 6} y={Y(0) - 6} textAnchor="end">
              Nifty
            </text>

            {/* Sectors, biggest first so small bubbles sit on top */}
            {placed.map(({ r, cx, cy, rad, side }) => {
              const on = !active || active === r.ind;
              const leftLabel = side === "l" || (side === null && cx > size.W - 120);
              const showLabel = side !== null || active === r.ind;
              return (
                <g
                  key={r.ind}
                  className={`smap-bubble ${r.quad} ${on ? "" : "dim"} ${active === r.ind ? "hot" : ""} ${r.count < FEW ? "few" : ""}`}
                  style={{ transform: entered ? `translate(${cx}px, ${cy}px)` : `translate(${X(0)}px, ${Y(0)}px) scale(0.2)`, opacity: entered ? undefined : 0 }}
                  onPointerEnter={() => setHover(r.ind)}
                  onPointerLeave={() => setHover(null)}
                  onClick={() => setPick(pick === r.ind ? null : r.ind)}
                  role="button"
                  tabIndex={0}
                  aria-label={`${r.ind}: middle stock ${pct(r.median)}, ${pct(r.rel)} against Nifty, ${QUAD[r.quad].label.toLowerCase()}`}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setPick(pick === r.ind ? null : r.ind)}
                >
                  <circle r={rad} />
                  {!showLabel ? null : (<>
                  <text x={leftLabel ? -rad - 5 : rad + 5} y={-1} textAnchor={leftLabel ? "end" : "start"} className="smap-name">
                    {industryShort(r.ind)}
                  </text>
                  <text x={leftLabel ? -rad - 5 : rad + 5} y={11} textAnchor={leftLabel ? "end" : "start"} className={`smap-val ${r.median >= 0 ? "up" : "down"}`}>
                    {pct(r.median)}
                    {r.count < FEW ? ` · ${r.count} stock${r.count > 1 ? "s" : ""}` : ""}
                  </text>
                  </>)}
                  <title>{`${r.ind}: middle stock ${pct(r.median)}, ${pct(r.rel)} vs Nifty, ${r.beat} of ${r.count} beat Nifty`}</title>
                </g>
              );
            })}
          </svg>
          <ul className="smap-legend">
            {(Object.keys(QUAD) as Quadrant[]).map((q) => (
              <li key={q}>
                <i className={q} /> <b>{QUAD[q].label}</b> {QUAD[q].note}
              </li>
            ))}
          </ul>
          <p className="smap-note">
            {PACE[w].note} Faded bubbles have fewer than {FEW} F&amp;O stocks, too few to call a sector trend.
          </p>
        </div>

        <aside className="smap-side">
          {sel ? (
            <div className="smap-drill">
              <div className="smap-drill-head">
                <button className="smap-back" onClick={() => setPick(null)}>
                  ← All sectors
                </button>
                <button className="smap-link" onClick={() => onShowBoard(sel.ind)}>
                  Open on boards
                </button>
              </div>
              <h3>{sel.ind}</h3>
              <p className="muted small">
                Middle stock <b className={sel.median >= 0 ? "up" : "down"}>{pct(sel.median)}</b> {WINDOW_NAME[w]}, {pct(sel.rel)} against Nifty. {sel.beat} of {sel.count} stocks beat Nifty.
              </p>
              <ol className="smap-stocks">
                {sel.stocks.map((s) => {
                  const maxAbs = Math.max(...sel.stocks.map((x) => Math.abs(x.r)), 0.01);
                  return (
                    <li key={s.s}>
                      <button onClick={() => onSelect(s.s)}>
                        <span className="ss-sym">{s.s}</span>
                        <span className="ss-bar">
                          <i className={s.r >= 0 ? "up" : "down"} style={{ width: `${(Math.abs(s.r) / maxAbs) * 100}%` }} />
                        </span>
                        <span className={s.r >= 0 ? "up" : "down"}>{pct(s.r)}</span>
                        <span className={`ss-beat ${s.r > niftyR ? "yes" : ""}`} title={s.r > niftyR ? "Beating Nifty" : "Behind Nifty"}>
                          {s.r > niftyR ? "▲" : "▽"}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
          ) : (
            <>
              <h3 className="h-label">
                All {rows.length} sectors · {WINDOW_NAME[w]}
              </h3>
              <ol className="smap-rank" key={w}>
                {rows.map((r, i) => {
                  const maxAbs = Math.max(...rows.map((x) => Math.abs(x.median)), 0.01);
                  return (
                    <li key={r.ind} style={{ ["--i" as string]: Math.min(i, 18) }}>
                      {i === niftyAt && (
                        <div className="smap-nifty-row">
                          <span>Nifty 50</span>
                          <span>{pct(niftyR)}</span>
                        </div>
                      )}
                      <button
                        className={`${hover === r.ind ? "hot" : ""} ${r.count < FEW ? "few" : ""}`}
                        title={r.count < FEW ? `Only ${r.count} F&O stock${r.count > 1 ? "s" : ""}: too few to call a sector trend` : undefined}
                        onPointerEnter={() => setHover(r.ind)}
                        onPointerLeave={() => setHover(null)}
                        onClick={() => setPick(r.ind)}
                      >
                        <span className="sr-rank">{r.rank}</span>
                        <span className="sr-name">
                          {industryShort(r.ind)}
                          {r.move !== 0 && <small className={r.move > 0 ? "up" : "down"}>{r.move > 0 ? `▲${r.move}` : `▼${-r.move}`}</small>}
                        </span>
                        <span className="sr-bar">
                          <i className={r.median >= 0 ? "up" : "down"} style={{ width: `${(Math.abs(r.median) / maxAbs) * 100}%` }} />
                        </span>
                        <span className={`sr-val ${r.median >= 0 ? "up" : "down"}`}>{pct(r.median)}</span>
                        <span className="sr-beat" title="Stocks beating Nifty">
                          {r.beat}/{r.count}
                        </span>
                      </button>
                    </li>
                  );
                })}
                {niftyAt === -1 && rows.length > 0 && (
                  <li>
                    <div className="smap-nifty-row">
                      <span>Nifty 50</span>
                      <span>{pct(niftyR)}</span>
                    </div>
                  </li>
                )}
              </ol>
              {w === "1D" && <p className="muted small smap-foot">▲▼ next to a name: places gained or lost in the ranking over the last 30 minutes.</p>}
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
