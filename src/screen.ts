// Screener: filters over the board the app already has (no extra API calls).
// Filters live in the URL (shareable) and in localStorage (your last screen comes back).
import type { BoardRow } from "./api.ts";
import type { Bias } from "./types.ts";
import PRESETS_JSON from "./screener-presets.json";

export type Signal = "ob" | "fvg-bull" | "fvg-bear" | "sweep-buy" | "sweep-sell" | "bos-up" | "bos-down" | "volume";
export type Near = "" | "support" | "resistance" | "bull-ob" | "bear-ob";
export type Sort = "strength" | "chg" | "rvol" | "near";

export type Filters = {
  bias: Bias[]; // empty = any
  minStrength: number; // 0–100
  minRvol: number; // 0 = any
  minChg: number | null; // % from yesterday's close
  maxChg: number | null;
  signals: Signal[]; // must have all
  near: Near;
  nearPct: number; // support / resistance: price within this % of the gap between them, from that side
  sector: string | null;
  sort: Sort;
};

export type Preset = { slug: string; name: string; title: string; description: string; explain: string; q: string };
export const PRESETS = PRESETS_JSON as Preset[];

export const EMPTY: Filters = { bias: [], minStrength: 0, minRvol: 0, minChg: null, maxChg: null, signals: [], near: "", nearPct: 15, sector: null, sort: "strength" };

export const SIGNALS: { id: Signal; label: string; tag: (t: string) => boolean }[] = [
  { id: "ob", label: "At order block", tag: (t) => t === "At order block" },
  { id: "sweep-sell", label: "Sell-side sweep", tag: (t) => t === "Sell-side sweep" },
  { id: "sweep-buy", label: "Buy-side sweep", tag: (t) => t === "Buy-side sweep" },
  { id: "bos-up", label: "Broke structure up", tag: (t) => t === "Broke structure up" },
  { id: "bos-down", label: "Broke structure down", tag: (t) => t === "Broke structure down" },
  { id: "fvg-bull", label: "In bullish FVG", tag: (t) => t === "In bullish FVG" },
  { id: "fvg-bear", label: "In bearish FVG", tag: (t) => t === "In bearish FVG" },
  { id: "volume", label: "Volume 1.5x+", tag: (t) => t.startsWith("Volume") },
];
const SIGNAL_IDS = new Set(SIGNALS.map((s) => s.id));
const BIASES = new Set<Bias>(["bullish", "bearish", "choppy"]);
const NEARS = new Set<Near>(["support", "resistance", "bull-ob", "bear-ob"]);
const SORTS = new Set<Sort>(["strength", "chg", "rvol", "near"]);

/* ---------- matching ---------- */

/** Support is simply the nearest level below price (often 0.1% away), so "near" means where price sits in the
    gap between support and resistance: 0 = at the level, 100 = at the other one. Null when it doesn't apply. */
export function nearDistance(r: BoardRow, near: Near): number | null {
  if (near === "support" || near === "resistance") {
    const { support: s, resistance: res, ltp } = r;
    if (s == null || res == null || res <= s || ltp < s || ltp > res) return null;
    return ((near === "support" ? ltp - s : res - ltp) / (res - s)) * 100;
  }
  if (near === "bull-ob" || near === "bear-ob") {
    const kind = near === "bull-ob" ? "bull" : "bear";
    return r.ob?.kind === kind && r.tags.includes("At order block") ? 0 : null;
  }
  return null;
}

export function matches(r: BoardRow, f: Filters): boolean {
  if (f.bias.length && !f.bias.includes(r.bias)) return false;
  if (r.strength < f.minStrength) return false;
  if (f.minRvol && r.rvol < f.minRvol) return false;
  if (f.minChg != null && r.chgPct < f.minChg) return false;
  if (f.maxChg != null && r.chgPct > f.maxChg) return false;
  if (f.sector && r.industry !== f.sector) return false;
  for (const s of f.signals) {
    const sig = SIGNALS.find((x) => x.id === s);
    if (sig && !r.tags.some(sig.tag)) return false;
  }
  if (f.near) {
    const d = nearDistance(r, f.near);
    if (d == null) return false;
    if ((f.near === "support" || f.near === "resistance") && d > f.nearPct) return false;
  }
  return true;
}

export function screen(rows: BoardRow[], f: Filters): BoardRow[] {
  const out = rows.filter((r) => matches(r, f));
  const by: Record<Sort, (a: BoardRow, b: BoardRow) => number> = {
    strength: (a, b) => b.strength - a.strength,
    chg: (a, b) => b.chgPct - a.chgPct,
    rvol: (a, b) => b.rvol - a.rvol,
    near: (a, b) => (nearDistance(a, f.near) ?? 1e9) - (nearDistance(b, f.near) ?? 1e9) || b.strength - a.strength,
  };
  return out.sort(f.sort === "near" && !f.near ? by.strength : by[f.sort]);
}

/** How many filters differ from "everything". */
export const activeCount = (f: Filters) =>
  (f.bias.length ? 1 : 0) + (f.minStrength ? 1 : 0) + (f.minRvol ? 1 : 0) + (f.minChg != null || f.maxChg != null ? 1 : 0) + f.signals.length + (f.near ? 1 : 0) + (f.sector ? 1 : 0);

/* ---------- URL ---------- */

const num = (s: string | null | undefined, lo: number, hi: number): number | null => {
  if (s == null || s.trim() === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null;
};

/** Short, readable query: b=bullish&s=60&v=2&c=2..&g=ob,sweep-sell&n=support:0.5&sec=Banks&o=near */
export function toQuery(f: Filters): string {
  const p = new URLSearchParams();
  if (f.bias.length) p.set("b", f.bias.join(","));
  if (f.minStrength) p.set("s", String(f.minStrength));
  if (f.minRvol) p.set("v", String(f.minRvol));
  if (f.minChg != null || f.maxChg != null) p.set("c", `${f.minChg ?? ""}..${f.maxChg ?? ""}`);
  if (f.signals.length) p.set("g", f.signals.join(","));
  if (f.near) p.set("n", f.near === "support" || f.near === "resistance" ? `${f.near}:${f.nearPct}` : f.near);
  if (f.sector) p.set("sec", f.sector);
  if (f.sort !== "strength") p.set("o", f.sort);
  return p.toString();
}

/** Anything unknown or out of range is dropped, so a hand-edited link can't break the page. */
export function fromQuery(q: string): Filters {
  const p = new URLSearchParams(q);
  const f: Filters = { ...EMPTY, bias: [], signals: [] };
  f.bias = (p.get("b") ?? "").split(",").filter((x): x is Bias => BIASES.has(x as Bias));
  f.minStrength = num(p.get("s"), 0, 100) ?? 0;
  f.minRvol = num(p.get("v"), 0, 20) ?? 0;
  const [lo, hi] = (p.get("c") ?? "").split("..");
  f.minChg = num(lo, -50, 50);
  f.maxChg = num(hi, -50, 50);
  f.signals = [...new Set((p.get("g") ?? "").split(","))].filter((x): x is Signal => SIGNAL_IDS.has(x as Signal));
  const [near, pct] = (p.get("n") ?? "").split(":");
  if (NEARS.has(near as Near)) {
    f.near = near as Near;
    f.nearPct = num(pct, 1, 50) ?? 15;
  }
  const sec = p.get("sec");
  f.sector = sec && sec.length <= 60 ? sec : null;
  const o = p.get("o") as Sort | null;
  f.sort = o && SORTS.has(o) ? o : "strength";
  if (f.sort === "near" && f.near !== "support" && f.near !== "resistance") f.sort = "strength"; // nothing to be near
  return f;
}

export const presetBySlug = (slug: string) => PRESETS.find((p) => p.slug === slug);

/** The address of a screen: /screener/<preset> when it is one, else /screener?… */
export function screenerPath(f: Filters): string {
  const preset = presetFor(f);
  const q = toQuery(f);
  return preset ? `/screener/${preset.slug}` : q ? `/screener?${q}` : "/screener";
}

/** The preset these filters are exactly, if any (so the URL can stay /screener/<slug>). */
export function presetFor(f: Filters): Preset | undefined {
  const q = toQuery(f);
  return PRESETS.find((p) => toQuery(fromQuery(p.q)) === q);
}

/* ---------- remembering the last screen ---------- */

const KEY = "nazar.screen.v1";
const LIST_KEY = "nazar.list.v1";
/** Which list was beside the chart last time (so a reload of /stock/X opened from the screener keeps it). */
export function savedList(): "board" | "screen" {
  try {
    return localStorage.getItem(LIST_KEY) === "screen" ? "screen" : "board";
  } catch {
    return "board";
  }
}
export function saveList(l: "board" | "screen") {
  try {
    localStorage.setItem(LIST_KEY, l);
  } catch {
    /* fine without it */
  }
}
export function savedQuery(): string | null {
  try {
    const v = localStorage.getItem(KEY);
    return typeof v === "string" && v.length < 500 ? v : null;
  } catch {
    return null;
  }
}
export function saveQuery(q: string) {
  try {
    localStorage.setItem(KEY, q);
  } catch {
    /* fine without it */
  }
}
