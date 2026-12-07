import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getJSON, type Board, type BoardRow } from "./api.ts";
import { industryShort, pct } from "./format.ts";
import { Roll } from "./motion.tsx";

type FlowData = { updatedAt: number; open: number; step: number; nifty: number[]; stocks: { s: string; p: number[] }[] };
type Line = { s: string; p: number[]; chg: number; ind: string; row?: BoardRow };
type Sector = { ind: string; cur: number; count: number; p: number[] };
type Hover = { s: string; k: number; x?: number; y?: number } | null;
type CardBox = { s: string; y: number; up: boolean };

const MOVERS = 10;
const MOBILE = "(max-width: 899px)";
const MOBILE_H = 460;
const hhmm = (t: number) => new Date((t + 19800) * 1000).toISOString().slice(11, 16);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.replace("#", ""), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
};

/** Where everything sits for a given size. The chart takes the left; on desktop the movers sit to the right. */
function geometry(W: number, H: number, mobile: boolean) {
  const chartW = mobile ? W : Math.round(W * 0.57);
  const gutter = mobile ? 108 : 176;
  const colW = mobile ? 34 : 60;
  const colX = chartW - colW - (mobile ? 2 : 10);
  const x1 = colX - (mobile ? 26 : 64);
  return { W, H, chartW, gutter, x0: gutter, x1, colX, colW, y0: 40, y1: H - 26, panelX: chartW + 64 };
}
type Geo = ReturnType<typeof geometry>;

function niceStep(span: number) {
  for (const s of [0.25, 0.5, 1, 2, 5, 10]) if (span / s <= 9) return s;
  return 20;
}

/**
 * Flow: every F&O stock's path through the day as one fan of lines (% from yesterday's close),
 * sector levels on the left, the whole market sorted into one column at "now", and the
 * strongest movers on the right. Hover a line to trace a stock; click to open its chart.
 */
export function Flow({ board, onSelect }: { board: Board; onSelect: (s: string) => void }) {
  const [data, setData] = useState<FlowData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [hover, setHover] = useState<Hover>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [size, setSize] = useState({ W: 0, H: 0, mobile: false });
  const [cards, setCards] = useState<CardBox[]>([]);
  const [progress, setProgress] = useState(0);

  const wrap = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const fx = useRef<HTMLCanvasElement>(null);
  const live = useRef<{ active: string | null; focus: string | null }>({ active: null, focus: null });
  const panel = useRef<HTMLDivElement>(null);

  /* ── Data: refetch whenever the board scan moves on ──────────────────── */
  useEffect(() => {
    const ctrl = new AbortController();
    getJSON<FlowData>("/api/flow", ctrl.signal)
      .then((d) => (setData(d), setErr(null)))
      .catch((e) => (e as Error).name !== "AbortError" && setErr((e as Error).message));
    return () => ctrl.abort();
  }, [board.updatedAt]);

  /* ── First reveal: lines draw in from the open ──────────────────────── */
  const revealed = useRef(false);
  useEffect(() => {
    if (!data || revealed.current) return;
    revealed.current = true;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setProgress(1);
    const t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const x = Math.min(1, (t - t0) / 1400);
      setProgress(1 - Math.pow(1 - x, 3));
      if (x < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [data]);

  /* ── Size ───────────────────────────────────────────────────────────── */
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const mobile = matchMedia(MOBILE).matches;
      setSize({ W: el.clientWidth, H: mobile ? MOBILE_H : el.clientHeight, mobile });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* ── Derived: lines, sectors, scale, ranks ──────────────────────────── */
  const rows = useMemo(() => new Map(board.rows.map((r) => [r.symbol, r])), [board]);
  const lines = useMemo<Line[]>(
    () =>
      (data?.stocks ?? []).map((st) => {
        const row = rows.get(st.s);
        return { s: st.s, p: st.p, chg: row?.chgPct ?? st.p[st.p.length - 1] ?? 0, ind: row?.industry ?? "Other", row };
      }),
    [data, rows],
  );
  const sorted = useMemo(() => [...lines].sort((a, b) => b.chg - a.chg), [lines]);
  const rank = useMemo(() => new Map(sorted.map((l, i) => [l.s, i])), [sorted]);
  const upCount = sorted.filter((l) => l.chg > 0).length;
  const downCount = sorted.filter((l) => l.chg < 0).length;

  const sectors = useMemo<Sector[]>(() => {
    const g = new Map<string, Line[]>();
    for (const l of lines) g.set(l.ind, [...(g.get(l.ind) ?? []), l]);
    return [...g.entries()]
      .map(([ind, ls]) => {
        const n = ls[0].p.length;
        const p = Array.from({ length: n }, (_, k) => ls.reduce((s, l) => s + (l.p[k] ?? 0), 0) / ls.length);
        // Same figure as the board and the Sector Map: the sector's middle stock at the official close.
        const med = board.sectors.find((x) => x.industry === ind)?.medChg;
        return { ind, count: ls.length, p, cur: med ?? p[n - 1] ?? 0 };
      })
      .sort((a, b) => b.cur - a.cur);
  }, [lines, board.sectors]);

  const domain = useMemo(() => {
    const v = lines.flatMap((l) => l.p).sort((a, b) => a - b);
    if (!v.length) return { lo: -1, hi: 1 };
    let lo = Math.min(v[Math.floor(v.length * 0.01)], ...(data?.nifty ?? []), -0.3);
    let hi = Math.max(v[Math.floor(v.length * 0.99)], ...(data?.nifty ?? []), 0.3);
    const pad = (hi - lo) * 0.06;
    lo -= pad;
    hi += pad;
    return { lo, hi };
  }, [lines, data]);

  const geo = useMemo(() => (size.W ? geometry(size.W, size.H, size.mobile) : null), [size]);
  const n = data ? Math.max(2, lines[0]?.p.length ?? data.nifty.length) : 2;
  const X = useCallback((k: number) => (geo ? geo.x0 + (k / (n - 1)) * (geo.x1 - geo.x0) : 0), [geo, n]);
  const Y = useCallback((v: number) => (geo ? geo.y0 + ((domain.hi - v) / (domain.hi - domain.lo)) * (geo.y1 - geo.y0) : 0), [geo, domain]);
  const rowH = geo && sorted.length ? (geo.y1 - geo.y0) / sorted.length : 0;

  /* Sector labels in the left gutter, nudged apart so none overlap. */
  const labels = useMemo(() => {
    if (!geo) return [];
    const gap = size.mobile ? 15 : 18;
    const items = sectors.map((s) => ({ ...s, y: clamp(Y(s.cur), geo.y0, geo.y1), ly: 0 })).sort((a, b) => a.y - b.y);
    items.forEach((it, i) => (it.ly = Math.max(it.y, i ? items[i - 1].ly + gap : geo.y0)));
    for (let i = items.length - 1; i >= 0; i--) items[i].ly = Math.min(items[i].ly, i < items.length - 1 ? items[i + 1].ly - gap : geo.y1);
    return items;
  }, [sectors, geo, Y, size.mobile]);

  /* Movers: strongest up and down, inside the focused sector when one is picked. */
  const pool = focus ? sorted.filter((l) => l.ind === focus) : sorted;
  const gainers = pool.filter((l) => l.chg > 0).slice(0, MOVERS);
  const losers = pool.filter((l) => l.chg < 0).slice(-MOVERS).reverse();

  const q = query.trim().toUpperCase();
  const found = q ? (lines.find((l) => l.s === q) ?? lines.find((l) => l.s.startsWith(q)) ?? null) : null;
  const active = hover?.s ?? found?.s ?? null;

  /* ── Measure the movers' cards so connectors can reach them ─────────── */
  const measure = useCallback(() => {
    const p = panel.current;
    const w = wrap.current;
    if (!p || !w || size.mobile) return setCards([]);
    const top = w.getBoundingClientRect().top;
    const pr = p.getBoundingClientRect();
    const out: CardBox[] = [];
    p.querySelectorAll<HTMLElement>("[data-card]").forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.left - pr.left > 4 || r.bottom < pr.top || r.top > pr.bottom) return; // first column, in view
      out.push({ s: el.dataset.card!, y: r.top - top + r.height / 2, up: el.dataset.up === "1" });
    });
    setCards(out);
  }, [size.mobile]);
  useLayoutEffect(() => measure(), [measure, data, focus, size]);

  /* ── Draw ───────────────────────────────────────────────────────────── */
  useEffect(() => {
    const c = cv.current;
    if (!c || !geo || !data || !lines.length) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = size.mobile ? geo.chartW : geo.W;
    c.width = Math.round(cw * dpr);
    c.height = Math.round(geo.H * dpr);
    c.style.width = `${cw}px`;
    c.style.height = `${geo.H}px`;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, geo.H);

    const root = getComputedStyle(document.documentElement);
    const BULL = root.getPropertyValue("--bull").trim() || "#26d07c";
    const BEAR = root.getPropertyValue("--bear").trim() || "#ff5b5b";
    const BLUE = root.getPropertyValue("--vwap").trim() || "#6aa8ff";
    const LINE = root.getPropertyValue("--line-2").trim() || "#2a313b";
    const DIM = root.getPropertyValue("--dim").trim() || "#5b6472";
    const mono = `11px ${root.getPropertyValue("--mono")}`;
    const { x0, x1, y0, y1, colX, colW } = geo;
    const kMax = progress * (n - 1);
    const fade = clamp((progress - 0.75) / 0.25, 0, 1);

    // Grid: % levels and hours.
    const step = niceStep(domain.hi - domain.lo);
    ctx.font = mono;
    ctx.textBaseline = "middle";
    ctx.textAlign = "right";
    for (let v = Math.ceil(domain.lo / step) * step; v <= domain.hi; v += step) {
      const y = Math.round(Y(v)) + 0.5;
      ctx.strokeStyle = Math.abs(v) < 1e-9 ? "rgba(255,255,255,0.22)" : rgba(LINE, 0.55);
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x1, y);
      ctx.stroke();
      ctx.fillStyle = DIM;
      ctx.fillText(`${v > 0 ? "+" : ""}${+v.toFixed(2)}`, x0 - 6, y);
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    const hourPx = (X(12) - X(0)) || 1;
    const every = hourPx < 44 ? 2 : 1; // hours between labels
    for (let k = 0; k < n; k++) {
      const t = data.open + k * data.step;
      if (((t + 19800) % 3600) !== 0 || k === 0) continue;
      if (Math.round((t + 19800) / 3600) % every) continue;
      const x = Math.round(X(k)) + 0.5;
      ctx.strokeStyle = rgba(LINE, 0.35);
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y1);
      ctx.stroke();
      ctx.fillStyle = DIM;
      ctx.fillText(hhmm(t), x, geo.H - 8);
    }

    // Sector levels: a leader from each label to its level, then across to now.
    for (const l of labels) {
      const on = !focus || focus === l.ind;
      ctx.strokeStyle = rgba(BLUE, on ? (focus ? 0.8 : 0.32) : 0.08);
      ctx.lineWidth = focus === l.ind ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(geo.gutter - 4, l.ly);
      ctx.bezierCurveTo(geo.gutter + 8, l.ly, x0 + 4, l.y, x0 + 16, l.y);
      ctx.lineTo(x0 + 16 + (x1 - x0 - 16) * progress, l.y);
      ctx.stroke();
    }
    ctx.lineWidth = 1;

    // Every stock's path, additive so dense bundles glow.
    const pathTo = (p: number[], limit: number) => {
      ctx.beginPath();
      ctx.moveTo(X(0), Y(p[0]));
      const whole = Math.floor(limit);
      for (let k = 1; k <= whole && k < p.length; k++) ctx.lineTo(X(k), Y(p[k]));
      const f = limit - whole;
      if (f > 0 && whole + 1 < p.length) ctx.lineTo(X(whole + f), Y(p[whole] + (p[whole + 1] - p[whole]) * f));
    };
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0 - 6, x1 - x0 + 1, y1 - y0 + 12);
    ctx.clip();
    ctx.globalCompositeOperation = "lighter";
    for (const l of lines) {
      const mine = focus ? l.ind === focus : true;
      const a = active ? (mine ? 0.09 : 0.025) : focus ? (mine ? 0.55 : 0.03) : 0.24;
      ctx.strokeStyle = rgba(l.chg >= 0 ? BULL : BEAR, a);
      pathTo(l.p, kMax);
      ctx.stroke();
    }
    ctx.restore();

    // Nifty, as the reference line.
    if (data.nifty.length > 1) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, y0 - 6, x1 - x0 + 1, y1 - y0 + 12);
      ctx.clip();
      ctx.strokeStyle = "rgba(255,255,255,0.85)";
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 4]);
      pathTo(data.nifty, kMax);
      ctx.stroke();
      ctx.restore();
      if (fade > 0) {
        const nv = data.nifty[data.nifty.length - 1];
        const nOfficial = board.indices.find((i) => i.id === "NIFTY")?.chgPct ?? nv;
        ctx.fillStyle = `rgba(255,255,255,${0.85 * fade})`;
        ctx.font = `600 ${mono}`;
        ctx.textAlign = "right";
        ctx.textBaseline = "bottom";
        ctx.fillText(`NIFTY ${pct(nOfficial)}`, x1 - 4, clamp(Y(nv), y0 + 14, y1) - 5);
      }
    }

    // "Now": the market sorted into one column, every line bending to its rank.
    ctx.strokeStyle = "rgba(255,255,255,0.5)";
    ctx.beginPath();
    ctx.moveTo(x1 + 0.5, y0 - 10);
    ctx.lineTo(x1 + 0.5, y1 + 4);
    ctx.stroke();
    if (fade > 0) {
      const maxAbs = Math.max(...sorted.map((l) => Math.abs(l.chg)), 0.01);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      sorted.forEach((l, i) => {
        const ry = y0 + (i + 0.5) * rowH;
        const ly = clamp(Y(l.chg), y0, y1);
        const mine = !focus || l.ind === focus;
        const col = l.chg >= 0 ? BULL : BEAR;
        ctx.strokeStyle = rgba(col, (active ? 0.05 : mine ? (focus ? 0.6 : 0.22) : 0.03) * fade);
        ctx.beginPath();
        ctx.moveTo(x1, ly);
        ctx.bezierCurveTo(x1 + (colX - x1) * 0.55, ly, x1 + (colX - x1) * 0.45, ry, colX, ry);
        ctx.stroke();
        ctx.fillStyle = rgba(col, (mine ? 0.85 : 0.2) * fade);
        const w = Math.max(1.5, (Math.abs(l.chg) / maxAbs) * colW);
        ctx.fillRect(colX, y0 + i * rowH, w, Math.max(1, rowH - (rowH > 3 ? 1 : 0)));
      });
      ctx.restore();
      if (upCount && downCount) {
        const dy = y0 + upCount * rowH;
        ctx.strokeStyle = `rgba(255,255,255,${0.7 * fade})`;
        ctx.beginPath();
        ctx.moveTo(colX - 4, dy);
        ctx.lineTo(colX + colW + 4, dy);
        ctx.stroke();
      }

      // Desktop: the strongest movers flow on into their cards.
      for (const cb of cards) {
        const i = rank.get(cb.s);
        if (i == null) continue;
        const ry = y0 + (i + 0.5) * rowH;
        const sx = colX + colW + 6;
        const ex = geo.panelX - 6;
        const hot = active === cb.s;
        ctx.strokeStyle = rgba(cb.up ? BULL : BEAR, (hot ? 0.95 : 0.4) * fade);
        ctx.lineWidth = hot ? 2 : 1;
        ctx.beginPath();
        ctx.moveTo(sx, ry);
        ctx.bezierCurveTo(sx + (ex - sx) * 0.5, ry, sx + (ex - sx) * 0.5, cb.y, ex, cb.y);
        ctx.stroke();
        ctx.fillStyle = rgba(cb.up ? BULL : BEAR, fade);
        ctx.beginPath();
        ctx.arc(ex, cb.y, hot ? 3.5 : 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.lineWidth = 1;
    }

    // The traced stock.
    const hl = active ? lines.find((l) => l.s === active) : null;
    if (hl && progress === 1) {
      const col = hl.chg >= 0 ? BULL : BEAR;
      ctx.save();
      ctx.shadowColor = col;
      ctx.shadowBlur = 10;
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.2;
      pathTo(hl.p, n - 1);
      ctx.stroke();
      const i = rank.get(hl.s)!;
      const ry = y0 + (i + 0.5) * rowH;
      const ly = clamp(Y(hl.chg), y0, y1);
      ctx.beginPath();
      ctx.moveTo(x1, ly);
      ctx.bezierCurveTo(x1 + (colX - x1) * 0.55, ly, x1 + (colX - x1) * 0.45, ry, colX, ry);
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.fillRect(colX - 2, ry - 1.5, colW + 4, 3);
      if (hover && hover.x != null) {
        const k = clamp(hover.k, 0, n - 1);
        ctx.strokeStyle = "rgba(255,255,255,0.35)";
        ctx.lineWidth = 1;
        ctx.shadowBlur = 0;
        ctx.beginPath();
        ctx.moveTo(X(k) + 0.5, y0);
        ctx.lineTo(X(k) + 0.5, y1);
        ctx.stroke();
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.arc(X(k), Y(hl.p[k]), 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }, [geo, data, lines, sorted, rank, labels, cards, domain, focus, active, hover, progress, n, X, Y, rowH, size.mobile, upCount, downCount, board.indices]);

  /* ── Moving dots: every stock's path, travelled like traffic ────────── */
  useEffect(() => {
    live.current = { active, focus };
  }, [active, focus]);

  useEffect(() => {
    const c = fx.current;
    if (!c || !geo || !data || !lines.length || progress < 1) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = size.mobile ? geo.chartW : geo.W;
    c.width = Math.round(cw * dpr);
    c.height = Math.round(geo.H * dpr);
    c.style.width = `${cw}px`;
    c.style.height = `${geo.H}px`;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const root = getComputedStyle(document.documentElement);
    const BULL = root.getPropertyValue("--bull").trim() || "#26d07c";
    const BEAR = root.getPropertyValue("--bear").trim() || "#ff5b5b";
    const { x1, y0, y1, colX, colW } = geo;
    const cardY = new Map(cards.map((cb) => [cb.s, cb.y]));

    // A track is one stock's whole journey as a polyline in screen space: through the day,
    // round the bend into its row of the "now" column, along its bar, and on into its card.
    type Track = { s: string; ind: string; col: string; xs: Float32Array; ys: Float32Array; cum: Float32Array; len: number; speed: number; phase: number; dots: number };
    const bez = (out: number[][], ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number, steps = 18) => {
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const u = 1 - t;
        out.push([u * u * u * ax + 3 * u * u * t * bx + 3 * u * t * t * cx + t * t * t * dx, u * u * u * ay + 3 * u * u * t * by + 3 * u * t * t * cy + t * t * t * dy]);
      }
    };
    const make = (s: string, ind: string, col: string, pts: number[][], dots: number): Track => {
      const m = pts.length;
      const xs = new Float32Array(m);
      const ys = new Float32Array(m);
      const cum = new Float32Array(m);
      for (let i = 0; i < m; i++) {
        xs[i] = pts[i][0];
        ys[i] = pts[i][1];
        cum[i] = i ? cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]) : 0;
      }
      const len = cum[m - 1] || 1;
      return { s, ind, col, xs, ys, cum, len, speed: 95 + Math.random() * 55, phase: Math.random() * len, dots };
    };
    const tracks: Track[] = [];
    for (const l of lines) {
      const pts: number[][] = [];
      for (let k = 0; k < l.p.length; k++) pts.push([X(k), clamp(Y(l.p[k]), y0, y1)]);
      const i = rank.get(l.s);
      if (i != null) {
        const ry = y0 + (i + 0.5) * rowH;
        const ly = clamp(Y(l.chg), y0, y1);
        if (Math.abs(pts[pts.length - 1][1] - ly) > 0.5) pts.push([x1, ly]);
        bez(pts, x1, ly, x1 + (colX - x1) * 0.55, ly, x1 + (colX - x1) * 0.45, ry, colX, ry);
        const cy = cardY.get(l.s);
        const bar = colX + colW + 6;
        pts.push([bar, ry]);
        if (cy != null) {
          const ex = geo.panelX - 6;
          bez(pts, bar, ry, bar + (ex - bar) * 0.5, ry, bar + (ex - bar) * 0.5, cy, ex, cy);
        }
      }
      tracks.push(make(l.s, l.ind, l.chg >= 0 ? BULL : BEAR, pts, size.mobile ? 1 : 2));
    }
    if (data.nifty.length > 1) {
      const pts = data.nifty.map((v, k) => [X(k), clamp(Y(v), y0, y1)]);
      tracks.push(make("NIFTY", "", "#ffffff", pts, 3));
    }

    // Point at distance d along a track (binary search on the cumulative lengths).
    const at = (t: Track, d: number): [number, number] => {
      let lo = 0;
      let hi = t.cum.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (t.cum[mid] < d) lo = mid + 1;
        else hi = mid;
      }
      const i = Math.max(1, lo);
      const seg = t.cum[i] - t.cum[i - 1] || 1;
      const f = (d - t.cum[i - 1]) / seg;
      return [t.xs[i - 1] + (t.xs[i] - t.xs[i - 1]) * f, t.ys[i - 1] + (t.ys[i] - t.ys[i - 1]) * f];
    };

    const rgb = (hex: string) => {
      const n = parseInt(hex.replace("#", ""), 16);
      return `${n >> 16},${(n >> 8) & 255},${n & 255}`;
    };
    const rgbOf = new Map<string, string>();
    for (const t of tracks) if (!rgbOf.has(t.col)) rgbOf.set(t.col, rgb(t.col));

    // Drawn in batches: one path per colour and per layer (glow, head, four tail steps), so a frame
    // is about twenty fills however many dots there are.
    const TAIL = [0.64, 0.48, 0.32, 0.16];
    let raf = 0;
    let last = performance.now();
    let clock = 0;
    const frame = (now: number) => {
      clock += Math.min(0.05, (now - last) / 1000); // no jump after a hidden tab
      last = now;
      ctx.clearRect(0, 0, cw, geo.H);
      ctx.globalCompositeOperation = "lighter";
      const { active: act, focus: foc } = live.current;
      type Layers = { glow: Path2D; head: Path2D; tail: Path2D[]; base: number; c: string; hot: boolean };
      const groups = new Map<string, Layers>();
      const layer = (c: string, base: number, hot: boolean) => {
        const key = `${c}|${base}|${hot}`;
        let g = groups.get(key);
        if (!g) groups.set(key, (g = { glow: new Path2D(), head: new Path2D(), tail: [new Path2D(), new Path2D(), new Path2D(), new Path2D()], base, c, hot }));
        return g;
      };
      const dot = (p: Path2D, x: number, y: number, r: number) => {
        p.moveTo(x + r, y);
        p.arc(x, y, r, 0, Math.PI * 2);
      };
      for (const t of tracks) {
        const nifty = t.s === "NIFTY";
        if (foc && !nifty && t.ind !== foc) continue;
        const hot = act === t.s;
        const base = act ? (hot ? 1 : 0.18) : nifty ? 0.9 : 0.75;
        const g = layer(rgbOf.get(t.col)!, base, hot);
        const n = hot ? 4 : t.dots;
        const step = hot ? 6 : 4.5;
        const rt = hot ? 2.2 : 1.3;
        for (let j = 0; j < n; j++) {
          const d = (t.phase + clock * t.speed * (hot ? 1.4 : 1) + (j * t.len) / n) % t.len;
          for (let k = 1; k <= 4; k++) {
            const dd = d - k * step;
            if (dd < 0) break;
            const [tx, ty] = at(t, dd);
            dot(g.tail[k - 1], tx, ty, rt * (1 - k * 0.12));
          }
          const [x, y] = at(t, d);
          dot(g.glow, x, y, hot ? 6 : 3.6);
          dot(g.head, x, y, hot ? 2.6 : 1.6);
        }
      }
      for (const g of groups.values()) {
        g.tail.forEach((p, i) => {
          ctx.fillStyle = `rgba(${g.c},${g.base * TAIL[i]})`;
          ctx.fill(p);
        });
        ctx.fillStyle = `rgba(${g.c},${g.base * 0.22})`;
        ctx.fill(g.glow);
        ctx.fillStyle = `rgba(${g.c},${g.base})`;
        ctx.fill(g.head);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [geo, data, lines, rank, rowH, cards, progress, size.mobile, X, Y]);

  /* ── Pointer: nearest line under the cursor, or a row of the column ─── */
  const onMove = (e: React.PointerEvent) => {
    if (!geo || !lines.length || progress < 1) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    if (x >= geo.colX - 4 && x <= geo.colX + geo.colW + 6 && y >= geo.y0 && y <= geo.y1) {
      const l = sorted[clamp(Math.floor((y - geo.y0) / rowH), 0, sorted.length - 1)];
      return setHover({ s: l.s, k: n - 1, x, y });
    }
    if (x < geo.x0 || x > geo.colX || y < geo.y0 - 8 || y > geo.y1 + 8) return setHover(null);
    const k = clamp(Math.round(((Math.min(x, geo.x1) - geo.x0) / (geo.x1 - geo.x0)) * (n - 1)), 0, n - 1);
    let best: Line | null = null;
    let d = 12;
    for (const l of lines) {
      if (focus && l.ind !== focus) continue;
      const dd = Math.abs(Y(l.p[k]) - y);
      if (dd < d) (d = dd), (best = l);
    }
    setHover(best ? { s: best.s, k, x, y } : null);
  };

  const tip = hover && hover.x != null ? lines.find((l) => l.s === hover.s) : null;

  return (
    <section className="flow" ref={wrap} aria-label="Market flow">
      <div className="flow-stage" ref={stage}>
        <canvas
          ref={cv}
          className="flow-canvas"
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          onClick={() => hover && onSelect(hover.s)}
          style={{ cursor: hover ? "pointer" : "default" }}
          role="img"
          aria-label={`${upCount} stocks up and ${downCount} down today. Nifty ${data?.nifty.length ? pct(data.nifty[data.nifty.length - 1]) : ""}.`}
        />
        <canvas ref={fx} className="flow-fx" aria-hidden="true" />
        {geo && (
          <>
            <div className={`flow-tools ${focus ? "has-focus" : ""}`} style={{ left: geo.x0, width: geo.x1 - geo.x0 }}>
              <input
                className="flow-search"
                placeholder={`Find one of ${lines.length || 218} stocks`}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && found && onSelect(found.s)}
                aria-label="Find a stock"
              />
              {focus && (
                <button className="flow-chip" onClick={() => setFocus(null)}>
                  {industryShort(focus)} ×
                </button>
              )}
              {data && <span className="flow-key"><i /> Nifty 50</span>}
            </div>
            <ul className="flow-sectors" style={{ width: geo.gutter - (size.mobile ? 30 : 52) }}>
              {labels.map((l) => (
                <li key={l.ind} style={{ top: l.ly }}>
                  <button className={`${focus === l.ind ? "on" : ""} ${focus && focus !== l.ind ? "off" : ""} ${l.count < 3 ? "few" : ""}`} onClick={() => setFocus(focus === l.ind ? null : l.ind)} title={`${l.ind}: middle stock ${pct(l.cur)} of ${l.count}${l.count < 3 ? " (too few stocks to read much into)" : ""}`}>
                    <span className="fs-name">{industryShort(l.ind)}</span>
                    <span className={`fs-pct ${l.cur >= 0 ? "up" : "down"}`}>{pct(l.cur)}</span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="flow-count" style={{ left: geo.colX - 10, width: geo.colW + 20 }}>
              <span className="up">▲ <Roll value={upCount} from0 ms={1200} /></span>
              <span className="down">▼ <Roll value={downCount} from0 ms={1200} /></span>
            </div>
            {/* "Now": a beam sweeping the line where every path meets the sorted column */}
            <div className={`flow-beam ${board.market.state}`} style={{ left: geo.x1 - 1, top: geo.y0 - 10, height: geo.y1 - geo.y0 + 14 }} aria-hidden="true" />
          </>
        )}
        {tip && hover && (
          <div className="flow-tip" style={{ left: clamp(hover.x! + 14, 0, (geo?.chartW ?? 300) - 190), top: clamp(hover.y! - 18, 0, (geo?.H ?? 400) - 90) }}>
            <b>{tip.s}</b> <span className="muted">{industryShort(tip.ind)}</span>
            <span>
              {data && hhmm(data.open + hover.k * data.step)} <b className={tip.p[hover.k] >= 0 ? "up" : "down"}>{pct(tip.p[hover.k])}</b>
            </span>
            <span className="muted">
              Now <b className={tip.chg >= 0 ? "up" : "down"}>{pct(tip.chg)}</b> · #{(rank.get(tip.s) ?? 0) + 1} of {sorted.length}
            </span>
          </div>
        )}
        {!data && <p className="flow-wait">{err ?? "Drawing today's flow…"}</p>}
      </div>

      <div className="flow-movers" ref={panel} onScroll={measure} style={geo && !size.mobile ? { left: geo.panelX } : undefined}>
        <Group title={focus ? `${industryShort(focus)}: up most` : "Up most today"} items={gainers} up rows={rows} active={active} onHover={setHover} onSelect={onSelect} />
        <Group title={focus ? `${industryShort(focus)}: down most` : "Down most today"} items={losers} up={false} rows={rows} active={active} onHover={setHover} onSelect={onSelect} />
      </div>
    </section>
  );
}

function Group({
  title,
  items,
  up,
  rows,
  active,
  onHover,
  onSelect,
}: {
  title: string;
  items: Line[];
  up: boolean;
  rows: Map<string, BoardRow>;
  active: string | null;
  onHover: (h: Hover) => void;
  onSelect: (s: string) => void;
}) {
  if (!items.length) return null;
  return (
    <div className="flow-group">
      <h3 className="h-label">{title}</h3>
      <div className="flow-cards">
        {items.map((l, i) => {
          const row = rows.get(l.s);
          return (
            <button
              key={l.s}
              data-card={l.s}
              data-up={up ? "1" : "0"}
              className={`flow-card ${up ? "is-up" : "is-down"} ${i < 2 ? "big" : ""} ${active === l.s ? "hot" : ""}`}
              onPointerEnter={() => onHover({ s: l.s, k: l.p.length - 1 })}
              onPointerLeave={() => onHover(null)}
              onFocus={() => onHover({ s: l.s, k: l.p.length - 1 })}
              onBlur={() => onHover(null)}
              onClick={() => onSelect(l.s)}
            >
              <span className="fc-top">
                <span className="fc-sym">{l.s}</span>
                {row && <span className={`fc-score ${row.bias}`} title={`Nazar strength ${row.strength}/100, ${row.bias}`}>{row.strength}</span>}
              </span>
              <span className={`fc-chg ${up ? "up" : "down"}`}>{pct(l.chg)}</span>
              <MiniPath p={l.p} up={up} />
              {row?.tags[0] && <span className="fc-tag">{row.tags[0]}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The stock's own path today, scaled to its card, with yesterday's close dashed. */
function MiniPath({ p, up }: { p: number[]; up: boolean }) {
  const w = 100;
  const h = 30;
  const lo = Math.min(0, ...p);
  const hi = Math.max(0, ...p);
  const span = hi - lo || 1;
  const y = (v: number) => h - 1 - ((v - lo) / span) * (h - 2);
  const pts = p.map((v, i) => `${((i / Math.max(1, p.length - 1)) * w).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  return (
    <svg className={`fc-path ${up ? "up" : "down"}`} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <line x1="0" x2={w} y1={y(0)} y2={y(0)} className="fc-zero" />
      <polyline points={`0,${h} ${pts} ${w},${h}`} className="fc-area" />
      <polyline points={pts} className="fc-line" />
    </svg>
  );
}
