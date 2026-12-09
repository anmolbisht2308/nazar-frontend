import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getJSON } from "./api.ts";
import { Roll } from "./motion.tsx";
import { parsePortfolio, readXlsx, type Holding, type Portfolio } from "./xlsx.ts";

// ---------- Types (mirror nazar-server src/funds.ts) ----------

type SearchHit = { code: number; name: string; plan: string; house: string; category: string; type: string };
type Facts = { expenseRatio: number | null; aumCr: number | null; managers: string[]; risk: string | null; launched: string | null; objective: string | null; minSip: number | null; lockInDays: number | null };
type Returns = { m1: number | null; m6: number | null; y1: number | null; y3: number | null; y5: number | null; y10: number | null };
type Side = {
  code: number;
  name: string;
  plan: string;
  house: string;
  category: string;
  type: string;
  isin: string | null;
  nav: { value: number; date: string };
  facts: Facts | null;
  stats: { returns: Returns; volatility: number | null; maxDrawdown: { pct: number; from: number; to: number }; since: number } | null;
  holdings: { asOf: string | null; source: string; items: Holding[] } | null;
  autoHoldings: boolean;
};
type Growth = { start: number; end: number; t: number[]; a: number[]; b: number[] } | null;
type Compare = { a: Side; b: Side; growth: { y1: Growth; y3: Growth; y5: Growth; max: Growth }; time: number };
type Picked = { code: number; name: string; plan: string; house: string };
type Uploaded = { file: string; portfolio: Portfolio; options: Portfolio[] };

const A = "a", B = "b";
const reduced = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- Small helpers ----------

const inr0 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const rupees = (x: number) => `₹${inr0.format(Math.round(x))}`;
const p2 = (x: number | null | undefined, signed = false) => (x == null ? "–" : `${signed && x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)}%`);
const crore = (x: number | null) => (x == null ? "–" : x >= 100_000 ? `₹${(x / 100_000).toFixed(2)} L cr` : `₹${inr0.format(x)} cr`);
const month = (iso: string | null) => (iso ? new Date(iso + "T00:00:00Z").toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" }) : "–");
const day = (ms: number) => new Date(ms).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const short = (name: string) => name.replace(/\s+(Fund|Scheme)$/i, "").replace(/\s+Limited$|\s+Ltd\.?$/i, "");
const company = (name: string) => name.replace(/\s+(Limited|Ltd\.?)$/i, "").replace(/\s+/g, " ");

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Adds "in" once the element scrolls into view, so each section animates when it is reached. */
function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [inView, setIn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced()) { setIn(true); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setIn(true); io.disconnect(); } }, { rootMargin: "0px 0px -12% 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, inView] as const;
}

// ---------- Overlap (by ISIN, equity and foreign equity only) ----------

const keyOf = (h: Holding) => h.isin ?? h.name.toLowerCase();
const equityOnly = (list: Holding[]) => list.filter((h) => h.kind === "equity" || h.kind === "foreign");

function overlapOf(aAll: Holding[], bAll: Holding[]) {
  const a = equityOnly(aAll), b = equityOnly(bAll);
  const mb = new Map(b.map((h) => [keyOf(h), h]));
  const common: { name: string; symbol: string | null; sector: string | null; a: number; b: number }[] = [];
  const shared = new Set<string>();
  for (const h of a) {
    const o = mb.get(keyOf(h));
    if (!o || shared.has(keyOf(h))) continue;
    shared.add(keyOf(h));
    common.push({ name: company(h.name), symbol: h.symbol ?? o.symbol, sector: h.sector ?? o.sector, a: h.weight, b: o.weight });
  }
  common.sort((x, y) => Math.min(y.a, y.b) - Math.min(x.a, x.b) || y.a + y.b - (x.a + x.b));
  const sectors = new Map<string, { a: number; b: number }>();
  for (const [list, k] of [[a, "a"], [b, "b"]] as const)
    for (const h of list) {
      const s = h.kind === "foreign" ? "Foreign equity" : sectorName(h.sector);
      const row = sectors.get(s) ?? { a: 0, b: 0 };
      row[k] += h.weight;
      sectors.set(s, row);
    }
  return {
    weight: common.reduce((s, c) => s + Math.min(c.a, c.b), 0),
    common,
    countA: a.length,
    countB: b.length,
    equityA: a.reduce((s, h) => s + h.weight, 0),
    equityB: b.reduce((s, h) => s + h.weight, 0),
    onlyA: a.filter((h) => !shared.has(keyOf(h))).sort((x, y) => y.weight - x.weight),
    onlyB: b.filter((h) => !shared.has(keyOf(h))).sort((x, y) => y.weight - x.weight),
    sectors: [...sectors].map(([name, v]) => ({ name, ...v })).sort((x, y) => Math.max(y.a, y.b) - Math.max(x.a, x.b)),
  };
}

/** AMCs spell industries differently ("Banks", "BANKS", "Pharmaceuticals & Biotechnology"): one display name. */
function sectorName(s: string | null) {
  if (!s) return "Other";
  const t = s.replace(/\s+/g, " ").trim();
  const title = t === t.toUpperCase() ? t.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : t;
  return title.replace(/\s*-\s*/g, " – ");
}

// ---------- Fund search box ----------

function Picker({ slot, value, onPick, autoFocus }: { slot: "a" | "b"; value: Picked | null; onPick: (p: Picked | null) => void; autoFocus?: boolean }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [cursor, setCursor] = useState(0);
  const dq = useDebounced(q, 160);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (dq.trim().length < 2) { setHits([]); return; }
    const ctrl = new AbortController();
    getJSON<{ results: SearchHit[] }>(`/api/funds/search?q=${encodeURIComponent(dq)}`, ctrl.signal)
      .then((r) => { setHits(r.results); setCursor(0); })
      .catch(() => {});
    return () => ctrl.abort();
  }, [dq]);

  useEffect(() => {
    const close = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);

  const choose = (h: SearchHit) => {
    onPick({ code: h.code, name: h.name, plan: h.plan, house: h.house });
    setQ("");
    setOpen(false);
  };

  return (
    <div className={`fp fp-${slot} ${value ? "has" : ""}`} ref={box}>
      <span className="fp-tag" aria-hidden="true">{slot.toUpperCase()}</span>
      {value ? (
        <button className="fp-chosen" onClick={() => onPick(null)} title="Change fund">
          <b>{value.name}</b>
          <span>{value.plan} · {value.house.replace(/ Mutual Fund$/, "")}</span>
          <span className="fp-x" aria-label="Change">✕</span>
        </button>
      ) : (
        <>
          <input
            autoFocus={autoFocus}
            value={q}
            placeholder={slot === A ? "First fund, e.g. Parag Parikh Flexi" : "Second fund, e.g. SBI Flexicap"}
            onChange={(e) => { setQ(e.target.value); setOpen(true); }}
            onFocus={() => setOpen(true)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setCursor((c) => Math.min(c + 1, hits.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
              else if (e.key === "Enter" && hits[cursor]) choose(hits[cursor]);
              else if (e.key === "Escape") setOpen(false);
            }}
            role="combobox"
            aria-expanded={open && hits.length > 0}
            aria-controls={`fp-list-${slot}`}
            aria-label={`Fund ${slot.toUpperCase()}`}
          />
          {open && hits.length > 0 && (
            <ul className="fp-list" id={`fp-list-${slot}`} role="listbox">
              {hits.map((h, i) => (
                <li key={h.code} role="option" aria-selected={i === cursor} className={i === cursor ? "on" : ""} onPointerDown={(e) => { e.preventDefault(); choose(h); }} onPointerEnter={() => setCursor(i)} style={{ animationDelay: `${i * 22}ms` }}>
                  <b>{h.name}</b>
                  <span>
                    <em className={h.plan === "Direct" ? "pl-d" : "pl-r"}>{h.plan}</em> {h.category} · {h.house.replace(/ Mutual Fund$/, "")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

// ---------- Growth of ₹10,000 ----------

type Period = "y1" | "y3" | "y5" | "max";
const PERIODS: [Period, string][] = [["y1", "1Y"], ["y3", "3Y"], ["y5", "5Y"], ["max", "Max"]];

function GrowthChart({ data, names }: { data: Compare["growth"]; names: [string, string] }) {
  const avail = PERIODS.filter(([k]) => data[k]);
  const [period, setPeriod] = useState<Period>(() => (data.y3 ? "y3" : avail[avail.length - 1]?.[0] ?? "y1"));
  const g = data[period] ?? data[avail[avail.length - 1]?.[0] ?? "y1"];
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(800);
  const [hover, setHover] = useState<number | null>(null);
  const [ref, inView] = useReveal<HTMLElement>();

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(300, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (!g) return null;
  const h = w < 600 ? 240 : 320;
  const pad = { l: 8, r: w < 600 ? 64 : 92, t: 16, b: 26 };
  const n = g.t.length;
  const all = [...g.a, ...g.b];
  const lo = Math.min(10_000, ...all) * 0.97, hi = Math.max(...all) * 1.02;
  const x = (i: number) => pad.l + (i / (n - 1)) * (w - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (h - pad.t - pad.b);
  const path = (vs: number[]) => vs.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const area = (vs: number[]) => `${path(vs)}L${x(n - 1).toFixed(1)},${h - pad.b}L${x(0)},${h - pad.b}Z`;
  const ticks = 4;
  const grid = Array.from({ length: ticks + 1 }, (_, i) => lo + ((hi - lo) * i) / ticks);
  const lastA = g.a[n - 1], lastB = g.b[n - 1];
  // Keep the two end labels apart.
  let ya = y(lastA), yb = y(lastB);
  if (Math.abs(ya - yb) < 30) { const mid = (ya + yb) / 2; const s = ya <= yb ? -1 : 1; ya = mid + s * 15; yb = mid - s * 15; }
  const hi_ = hover ?? n - 1;
  const years = (g.end - g.start) / (365.25 * 86_400_000);

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * w;
    setHover(Math.max(0, Math.min(n - 1, Math.round(((px - pad.l) / (w - pad.l - pad.r)) * (n - 1)))));
  };

  return (
    <section className={`fc-sec fc-growth ${inView ? "in" : ""}`} ref={ref}>
      <div className="fc-sec-head">
        <div>
          <h3>Growth of ₹10,000</h3>
          <p className="muted small">Invested in both on {day(g.start)}, {years >= 1 ? `${years.toFixed(1)} years` : `${Math.round(years * 12)} months`} ago. NAV-based, so after each fund's expenses.</p>
        </div>
        <div className="seg" role="tablist" aria-label="Period">
          {avail.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={period === k} className={period === k ? "on" : ""} onClick={() => { setPeriod(k); setHover(null); }}>{label}</button>
          ))}
        </div>
      </div>
      <div className="gc-legend">
        {(["a", "b"] as const).map((k, i) => {
          const v = (k === "a" ? g.a : g.b)[hi_];
          return (
            <div key={k} className={`gc-key gc-${k}`}>
              <span className="gc-swatch" aria-hidden="true" />
              <span className="gc-name">{short(names[i])}</span>
              <b><Roll value={v} format={rupees} ms={hover == null ? 900 : 120} from0 /></b>
              <span className={v >= 10_000 ? "up" : "down"}>{p2((v / 10_000 - 1) * 100, true)}</span>
            </div>
          );
        })}
        <span className="gc-date muted small">{hover == null ? `to ${day(g.end)}` : day(g.t[hover])}</span>
      </div>
      <div className="gc-wrap" ref={wrap}>
        <svg key={`${period}-${w}`} width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="gc" onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label={`Growth of ₹10,000: ${names[0]} ${rupees(lastA)}, ${names[1]} ${rupees(lastB)}`}>
          <defs>
            <linearGradient id="gc-fa" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--fa)" stopOpacity="0.22" /><stop offset="1" stopColor="var(--fa)" stopOpacity="0" /></linearGradient>
            <linearGradient id="gc-fb" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--fb)" stopOpacity="0.18" /><stop offset="1" stopColor="var(--fb)" stopOpacity="0" /></linearGradient>
            <clipPath id="gc-reveal"><rect className="gc-reveal" x="0" y="0" width={w} height={h} /></clipPath>
          </defs>
          {grid.map((v) => (
            <g key={v}>
              <line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} className="gc-grid" />
              <text x={pad.l + 2} y={y(v) - 5} className="gc-tick">{v >= 100_000 ? `${(v / 100_000).toFixed(1)}L` : `${(v / 1000).toFixed(0)}k`}</text>
            </g>
          ))}
          <line x1={pad.l} x2={w - pad.r} y1={y(10_000)} y2={y(10_000)} className="gc-base" />
          <g clipPath="url(#gc-reveal)">
            <path d={area(g.b)} fill="url(#gc-fb)" />
            <path d={area(g.a)} fill="url(#gc-fa)" />
          </g>
          <path d={path(g.b)} className="gc-line gc-line-b" pathLength={1} />
          <path d={path(g.a)} className="gc-line gc-line-a" pathLength={1} />
          {[0, Math.floor((n - 1) / 2), n - 1].map((i) => (
            <text key={i} x={x(i)} y={h - 8} className="gc-tick" textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}>{month(new Date(g.t[i]).toISOString().slice(0, 10))}</text>
          ))}
          {hover != null && (
            <g className="gc-hover">
              <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={h - pad.b} />
              <circle cx={x(hover)} cy={y(g.b[hover])} r={5} className="gc-dot-b" />
              <circle cx={x(hover)} cy={y(g.a[hover])} r={5} className="gc-dot-a" />
            </g>
          )}
          <g className="gc-ends">
            <circle cx={x(n - 1)} cy={y(lastA)} r={4} className="gc-dot-a gc-pulse" />
            <circle cx={x(n - 1)} cy={y(lastB)} r={4} className="gc-dot-b gc-pulse" />
            <text x={x(n - 1) + 8} y={ya + 4} className="gc-end gc-end-a">{rupees(lastA)}</text>
            <text x={x(n - 1) + 8} y={yb + 4} className="gc-end gc-end-b">{rupees(lastB)}</text>
          </g>
        </svg>
      </div>
    </section>
  );
}

// ---------- Head to head ----------

type Row = { label: string; a: number | null; b: number | null; fmt: (x: number) => string; better?: "high" | "low"; note?: string };

function HeadToHead({ a, b }: { a: Side; b: Side }) {
  const [ref, inView] = useReveal<HTMLElement>();
  const r = (s: Side) => s.stats?.returns;
  const rows: Row[] = [
    { label: "1 month", a: r(a)?.m1 ?? null, b: r(b)?.m1 ?? null, fmt: (x) => p2(x, true), better: "high" },
    { label: "6 months", a: r(a)?.m6 ?? null, b: r(b)?.m6 ?? null, fmt: (x) => p2(x, true), better: "high" },
    { label: "1 year", a: r(a)?.y1 ?? null, b: r(b)?.y1 ?? null, fmt: (x) => p2(x, true), better: "high" },
    { label: "3 years / yr", a: r(a)?.y3 ?? null, b: r(b)?.y3 ?? null, fmt: (x) => p2(x, true), better: "high" },
    { label: "5 years / yr", a: r(a)?.y5 ?? null, b: r(b)?.y5 ?? null, fmt: (x) => p2(x, true), better: "high" },
    { label: "10 years / yr", a: r(a)?.y10 ?? null, b: r(b)?.y10 ?? null, fmt: (x) => p2(x, true), better: "high" },
    { label: "Volatility", a: a.stats?.volatility ?? null, b: b.stats?.volatility ?? null, fmt: (x) => p2(x), better: "low", note: "Yearly swing of weekly returns, last 3 years" },
    { label: "Worst fall", a: a.stats?.maxDrawdown.pct ?? null, b: b.stats?.maxDrawdown.pct ?? null, fmt: (x) => p2(x), better: "high", note: "Largest peak-to-trough drop, last 3 years" },
    { label: "Expense ratio", a: a.facts?.expenseRatio ?? null, b: b.facts?.expenseRatio ?? null, fmt: (x) => `${x.toFixed(2)}%`, better: "low", note: "Yearly cost, already taken out of the NAV" },
    { label: "Fund size", a: a.facts?.aumCr ?? null, b: b.facts?.aumCr ?? null, fmt: (x) => crore(x) },
  ];
  const visible = rows.filter((row) => row.a != null || row.b != null);
  return (
    <section className={`fc-sec fc-h2h ${inView ? "in" : ""}`} ref={ref}>
      <div className="fc-sec-head">
        <div>
          <h3>Head to head</h3>
          <p className="muted small">Returns over 1 year are yearly (CAGR). ● marks the higher return, the smaller fall, the calmer ride or the lower cost.</p>
        </div>
      </div>
      <div className="h2h" role="table" aria-label="Head to head">
        <div className="h2h-row h2h-names" role="row">
          <span role="columnheader" className="h2h-n h2h-n-a">{short(a.name)}</span>
          <span role="columnheader" />
          <span role="columnheader" className="h2h-n h2h-n-b">{short(b.name)}</span>
        </div>
        {visible.map((row, i) => {
          const max = Math.max(Math.abs(row.a ?? 0), Math.abs(row.b ?? 0)) || 1;
          const win = row.better && row.a != null && row.b != null && row.a !== row.b ? ((row.better === "high" ? row.a > row.b : row.a < row.b) ? "a" : "b") : null;
          return (
            <div key={row.label} className="h2h-row" role="row" style={{ ["--i" as string]: i }} title={row.note}>
              <span className={`h2h-v h2h-va ${win === "a" ? "win" : ""}`} role="cell">
                <span className="h2h-num">{row.a == null ? "–" : row.fmt(row.a)}</span>
                <span className="h2h-bar"><i style={{ ["--w" as string]: row.a == null ? 0 : Math.abs(row.a) / max }} className={row.a != null && row.a < 0 ? "neg" : ""} /></span>
              </span>
              <span className="h2h-label" role="rowheader">{row.label}{row.note && <small>{row.note}</small>}</span>
              <span className={`h2h-v h2h-vb ${win === "b" ? "win" : ""}`} role="cell">
                <span className="h2h-bar"><i style={{ ["--w" as string]: row.b == null ? 0 : Math.abs(row.b) / max }} className={row.b != null && row.b < 0 ? "neg" : ""} /></span>
                <span className="h2h-num">{row.b == null ? "–" : row.fmt(row.b)}</span>
              </span>
            </div>
          );
        })}
      </div>
      <dl className="h2h-facts">
        {[a, b].map((s, i) => (
          <div key={s.code} className={`h2h-fact h2h-fact-${i ? "b" : "a"}`}>
            <dt>Risk label</dt><dd>{s.facts?.risk ?? "–"}</dd>
            <dt>Category</dt><dd>{s.category}</dd>
            <dt>Started</dt><dd>{s.facts?.launched ? month(s.facts.launched) : "–"}</dd>
            <dt>Managers</dt><dd>{s.facts?.managers.length ? s.facts.managers.slice(0, 3).join(", ") + (s.facts.managers.length > 3 ? ` +${s.facts.managers.length - 3}` : "") : "–"}</dd>
            {s.facts?.lockInDays ? (<><dt>Lock-in</dt><dd>{Math.round(s.facts.lockInDays / 365)} years</dd></>) : null}
          </div>
        ))}
      </dl>
    </section>
  );
}

// ---------- Overlap: Venn ----------

function Venn({ ov }: { ov: ReturnType<typeof overlapOf> }) {
  const [ref, inView] = useReveal<HTMLDivElement>();
  const R = 74;
  // Distance between the circle centres: 2R (no overlap) … 0 (identical), from the shared weight.
  const share = Math.min(1, ov.weight / 100);
  const d = 2 * R * (1 - share);
  return (
    <div className={`venn ${inView ? "in" : ""}`} ref={ref}>
      <svg viewBox="0 0 320 180" role="img" aria-label={`${ov.weight.toFixed(1)}% of the money sits in the same stocks`}>
        <circle className="venn-a" cx={160} cy={90} r={R} style={{ ["--dx" as string]: `${-d / 2}px` }} />
        <circle className="venn-b" cx={160} cy={90} r={R} style={{ ["--dx" as string]: `${d / 2}px` }} />
        <text x={160} y={92} className="venn-pct" textAnchor="middle"><Roll value={inView ? ov.weight : 0} format={(x) => `${x.toFixed(1)}%`} ms={1100} /></text>
        <text x={160} y={112} className="venn-lbl" textAnchor="middle">OVERLAP</text>
      </svg>
      <p className="venn-cap">
        <span className="ca">{ov.countA}</span> stocks · <b>{ov.common.length}</b> in both · <span className="cb">{ov.countB}</span> stocks
      </p>
    </div>
  );
}

function Mirror({ title, sub, rows, names, linkable, onSelect }: { title: string; sub: string; rows: { name: string; symbol?: string | null; a: number; b: number }[]; names: [string, string]; linkable: Set<string>; onSelect: (s: string) => void }) {
  const [ref, inView] = useReveal<HTMLElement>();
  const max = Math.max(1, ...rows.flatMap((r) => [r.a, r.b]));
  return (
    <section className={`fc-sec ${inView ? "in" : ""}`} ref={ref}>
      <div className="fc-sec-head"><div><h3>{title}</h3><p className="muted small">{sub}</p></div></div>
      <div className="mir">
        <div className="mir-row mir-head"><span className="mir-a">{short(names[0])}</span><span /><span className="mir-b">{short(names[1])}</span></div>
        {rows.map((r, i) => (
          <div className="mir-row" key={r.name} style={{ ["--i" as string]: i }}>
            <span className="mir-side mir-a">
              <em>{r.a ? `${r.a.toFixed(2)}%` : "–"}</em>
              <span className="mir-bar">{r.a > 0 && <i style={{ ["--w" as string]: r.a / max }} />}</span>
            </span>
            <span className="mir-name">
              {r.symbol && linkable.has(r.symbol) ? (
                <button onClick={() => onSelect(r.symbol!)} title={`Open ${r.symbol} on the scanner`}>{r.name}</button>
              ) : (
                r.name
              )}
            </span>
            <span className="mir-side mir-b">
              <span className="mir-bar">{r.b > 0 && <i style={{ ["--w" as string]: r.b / max }} />}</span>
              <em>{r.b ? `${r.b.toFixed(2)}%` : "–"}</em>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

function OnlyIn({ list, side, name, linkable, onSelect }: { list: Holding[]; side: "a" | "b"; name: string; linkable: Set<string>; onSelect: (s: string) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, 12);
  const total = list.reduce((s, h) => s + h.weight, 0);
  return (
    <div className={`only only-${side}`}>
      <h4>Only in {short(name)} <span className="muted">· {list.length} stocks, {total.toFixed(1)}% of the fund</span></h4>
      <ol>
        {shown.map((h, i) => (
          <li key={keyOf(h)} style={{ ["--i" as string]: i }}>
            {h.symbol && linkable.has(h.symbol) ? <button onClick={() => onSelect(h.symbol!)}>{company(h.name)}</button> : <span>{company(h.name)}</span>}
            <em>{h.weight.toFixed(2)}%</em>
          </li>
        ))}
      </ol>
      {list.length > 12 && <button className="linkish" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${list.length}`}</button>}
    </div>
  );
}

// ---------- Holdings from a dropped file ----------

const STOP = new Set(["fund", "the", "plan", "scheme", "direct", "regular", "growth", "option", "of", "erstwhile", "known", "as", "formerly", "mutual"]);
const tokens = (s: string) =>
  s.toLowerCase().replace(/&/g, " and ").replace(/\b(mid|small|large|flexi|multi)\s*cap\b/g, "$1cap").replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w && !STOP.has(w));
function bestSheet(name: string, list: Portfolio[]) {
  const want = tokens(name);
  let best = list[0], score = -1;
  for (const p of list) {
    const have = tokens(p.title + " " + p.sheet);
    const s = want.filter((w) => have.includes(w)).length / Math.max(1, Math.max(want.length, have.length));
    if (s > score) { score = s; best = p; }
  }
  return best;
}

function Drop({ side, fund, onLoad }: { side: "a" | "b"; fund: Side; onLoad: (u: Uploaded) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const read = async (file: File) => {
    setBusy(true);
    setErr(null);
    try {
      const sheets = await readXlsx(new Uint8Array(await file.arrayBuffer()));
      const options = sheets.map(parsePortfolio).filter((p): p is Portfolio => !!p && p.items.length > 0);
      if (!options.length) throw new Error("No holdings table found. It needs a header row with ISIN and % to NAV (the SEBI monthly portfolio format).");
      const portfolio = bestSheet(fund.name, options);
      const isins = [...new Set(options.flatMap((o) => o.items.map((h) => h.isin).filter(Boolean)))] as string[];
      const sym: Record<string, string> = {};
      for (let i = 0; i < isins.length; i += 250) Object.assign(sym, (await getJSON<{ symbols: Record<string, string> }>(`/api/funds/symbols?isin=${isins.slice(i, i + 250).join(",")}`).catch(() => ({ symbols: {} }))).symbols);
      for (const o of options) for (const h of o.items) h.symbol = h.isin ? sym[h.isin] ?? null : null;
      onLoad({ file: file.name, portfolio, options });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={`drop drop-${side} ${over ? "over" : ""} ${busy ? "busy" : ""}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) read(f); }}
    >
      <div className="drop-icon" aria-hidden="true"><span /><span /><span /></div>
      <p>Nazar can't fetch <b>{fund.house}</b>'s holdings by itself, so add them here.</p>
      <p className="muted small">Download the latest monthly portfolio (.xlsx) from {fund.house}'s website (usually Downloads → Portfolio disclosure), then drop it here or choose it. It's read in your browser; nothing is uploaded.</p>
      <button className="btn" onClick={() => input.current?.click()} disabled={busy}>{busy ? "Reading…" : "Choose file"}</button>
      <input ref={input} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); e.target.value = ""; }} />
      {err && <p className="drop-err">{err}</p>}
    </div>
  );
}

// ---------- The page ----------

function parseHash(): [number | null, number | null] {
  const m = location.hash.match(/^#funds\/(\d+)?-(\d+)?/);
  return m ? [m[1] ? Number(m[1]) : null, m[2] ? Number(m[2]) : null] : [null, null];
}

export function Funds({ linkable, onSelect }: { linkable: Set<string>; onSelect: (s: string) => void }) {
  const [pa, setPa] = useState<Picked | null>(null);
  const [pb, setPb] = useState<Picked | null>(null);
  const [codes, setCodes] = useState<[number | null, number | null]>(parseHash);
  const [data, setData] = useState<Compare | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [up, setUp] = useState<{ a?: Uploaded; b?: Uploaded }>({});

  // Keep the URL shareable: #funds/<codeA>-<codeB>
  useEffect(() => {
    const [a, b] = codes;
    history.replaceState(null, "", a || b ? `#funds/${a ?? ""}-${b ?? ""}` : "#funds");
  }, [codes]);

  useEffect(() => {
    const [a, b] = codes;
    setData(null);
    setUp({});
    if (!a || !b) return;
    if (a === b) { setErr("Pick two different funds."); return; }
    const ctrl = new AbortController();
    setLoading(true);
    setErr(null);
    getJSON<Compare>(`/api/funds/compare?a=${a}&b=${b}`, ctrl.signal)
      .then((d) => {
        setData(d);
        setPa({ code: d.a.code, name: d.a.name, plan: d.a.plan, house: d.a.house });
        setPb({ code: d.b.code, name: d.b.name, plan: d.b.plan, house: d.b.house });
      })
      .catch((e) => { if ((e as Error).name !== "AbortError") setErr((e as Error).message); })
      .finally(() => setLoading(false));
    return () => ctrl.abort();
  }, [codes]);

  const pick = useCallback((slot: "a" | "b", p: Picked | null) => {
    if (slot === A) setPa(p); else setPb(p);
    setCodes((c) => (slot === A ? [p?.code ?? null, c[1]] : [c[0], p?.code ?? null]));
  }, []);

  const swap = () => {
    setPa(pb); setPb(pa);
    setCodes(([a, b]) => [b, a]);
  };

  const hold = (s: Side, u?: Uploaded) => (u ? { items: u.portfolio.items, asOf: u.portfolio.asOf, from: `your file ${u.file}` } : s.holdings ? { items: s.holdings.items, asOf: s.holdings.asOf, from: s.house } : null);
  const ha = data ? hold(data.a, up.a) : null;
  const hb = data ? hold(data.b, up.b) : null;
  const ov = useMemo(() => (ha && hb ? overlapOf(ha.items, hb.items) : null), [ha, hb]);
  const names: [string, string] = data ? [data.a.name, data.b.name] : ["", ""];

  return (
    <div className="funds">
      <div className="fc-hero">
        <h2>Compare two mutual funds</h2>
        <p className="muted">Returns, risk, cost and, from each AMC's monthly disclosure, the stocks both funds own.</p>
      </div>

      <div className="fc-pick">
        <Picker slot="a" value={pa} onPick={(p) => pick("a", p)} autoFocus={!codes[0]} />
        <button className="fc-swap" onClick={swap} disabled={!pa && !pb} aria-label="Swap funds" title="Swap">⇄</button>
        <Picker slot="b" value={pb} onPick={(p) => pick("b", p)} />
      </div>

      {!codes[0] || !codes[1] ? (
        <div className="fc-empty">
          <div className="fc-orbs" aria-hidden="true"><span className="o-a" /><span className="o-b" /></div>
          <p className="muted">Pick two funds to see how much they overlap.</p>
          <div className="fc-try">
            <span className="muted small">Try</span>
            <button className="chip" onClick={() => setCodes([122639, 119718])}>Parag Parikh Flexi vs SBI Flexicap</button>
            <button className="chip" onClick={() => setCodes([119598, 119718])}>SBI Large Cap vs SBI Flexicap</button>
            <button className="chip" onClick={() => setCodes([122639, 118955])}>Parag Parikh Flexi vs HDFC Flexi Cap</button>
          </div>
        </div>
      ) : loading || (!data && !err) ? (
        <div className="fc-loading" aria-live="polite">
          <div className="fc-orbs merging" aria-hidden="true"><span className="o-a" /><span className="o-b" /></div>
          <p className="muted">Reading NAV history and portfolio disclosures…</p>
        </div>
      ) : err ? (
        <p className="error-bar">{err}</p>
      ) : data ? (
        <div className="fc-body">
          <div className="fc-cards">
            {[data.a, data.b].map((s, i) => (
              <article key={s.code} className={`fc-card fc-card-${i ? "b" : "a"}`} style={{ ["--i" as string]: i }}>
                <span className="fc-card-tag">{i ? "B" : "A"}</span>
                <h3>{s.name}</h3>
                <p className="muted small">{s.plan} · {s.category} · {s.house}</p>
                <div className="fc-card-nav">
                  <span className="muted small">NAV</span>
                  <b><Roll value={s.nav.value} format={(x) => `₹${x.toFixed(2)}`} from0 ms={900} /></b>
                  <span className="muted small">{day(Date.parse(s.nav.date))}</span>
                </div>
              </article>
            ))}
          </div>

          <GrowthChart data={data.growth} names={names} />
          <HeadToHead a={data.a} b={data.b} />

          <section className="fc-sec fc-hold">
            <div className="fc-sec-head">
              <div>
                <h3>What they own</h3>
                <p className="muted small">
                  Stock holdings from each AMC's monthly portfolio disclosure
                  {ha && <> · A as of {month(ha.asOf)} ({ha.from})</>}
                  {hb && <> · B as of {month(hb.asOf)} ({hb.from})</>}. Overlap counts the smaller weight of every stock both hold.
                </p>
              </div>
            </div>
            <div className="fc-hold-top">
              {ov ? <Venn ov={ov} /> : null}
              {!ha && <Drop side="a" fund={data.a} onLoad={(u) => setUp((x) => ({ ...x, a: u }))} />}
              {!hb && <Drop side="b" fund={data.b} onLoad={(u) => setUp((x) => ({ ...x, b: u }))} />}
              {ov && (
                <div className="fc-ovtext">
                  <p>
                    <b>{ov.weight.toFixed(1)}%</b> of the money sits in the same {ov.common.length} stocks.{" "}
                    {ov.weight >= 50 ? "These two funds largely hold the same companies." : ov.weight >= 25 ? "They share a fair core of companies, and differ on the rest." : "They mostly hold different companies."}
                  </p>
                  <p className="muted small">In stocks: A {ov.equityA.toFixed(1)}% of the fund, B {ov.equityB.toFixed(1)}% (the rest is cash, bonds or other assets).</p>
                  {(["a", "b"] as const).map((k) => up[k] && up[k]!.options.length > 1 ? (
                    <label key={k} className="small sheet-pick">
                      Sheet for {k.toUpperCase()}:{" "}
                      <select value={up[k]!.portfolio.sheet} onChange={(e) => setUp((x) => ({ ...x, [k]: { ...x[k]!, portfolio: x[k]!.options.find((o) => o.sheet === e.target.value)! } }))}>
                        {up[k]!.options.map((o) => <option key={o.sheet} value={o.sheet}>{o.title}</option>)}
                      </select>
                    </label>
                  ) : null)}
                </div>
              )}
            </div>
          </section>

          {ov && ov.common.length > 0 && (
            <Mirror title="Stocks in both" sub="Weight in each fund, biggest shared positions first." rows={ov.common.slice(0, 20)} names={names} linkable={linkable} onSelect={onSelect} />
          )}
          {ov && (
            <Mirror title="Sector mix" sub="Share of each fund in each industry, as the AMC labels it." rows={ov.sectors.slice(0, 14)} names={names} linkable={new Set()} onSelect={onSelect} />
          )}
          {ov && (
            <section className="fc-sec fc-only in">
              <OnlyIn list={ov.onlyA} side="a" name={names[0]} linkable={linkable} onSelect={onSelect} />
              <OnlyIn list={ov.onlyB} side="b" name={names[1]} linkable={linkable} onSelect={onSelect} />
            </section>
          )}

          <p className="fineprint">
            NAV from AMFI via mfapi.in; expense ratio, fund size, risk label and managers from Kuvera's public fund data; holdings from the AMCs' own monthly disclosures. Past returns don't predict future returns. A research aid for personal use, not investment advice.
          </p>
        </div>
      ) : null}
    </div>
  );
}
