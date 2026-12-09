// "My stocks": a watchlist kept in this browser only (no account, nothing sent anywhere).
// It reuses the board the app already fetches every 30 s, so it adds no API calls.
import { useSyncExternalStore } from "react";
import type { BoardRow } from "./api.ts";

const LIST_KEY = "nazar.watch.v1";
const SEEN_KEY = "nazar.seen.v2";
/** Away this long and "since you last looked" moves up to when you left. A quick reload doesn't. */
export const STALE_MS = 20 * 60_000;
const ALERT_KEY = "nazar.alerts.v1";
export const MAX_WATCH = 30;

const read = <T,>(k: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
};
const write = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* private mode or storage full: the feature just doesn't persist */
  }
};

/* ---------- the list ---------- */

const SYMBOL = /^[A-Z0-9&_-]{1,20}$/;
/** Whatever is stored, come back with a clean list (a corrupted value must never blank the app). */
const readList = (): string[] => {
  const v: unknown = read<unknown>(LIST_KEY, []);
  return Array.isArray(v) ? [...new Set(v.filter((s): s is string => typeof s === "string" && SYMBOL.test(s)))].slice(0, MAX_WATCH) : [];
};

let list: string[] = typeof window === "undefined" ? [] : readList();
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

if (typeof window !== "undefined")
  window.addEventListener("storage", (e) => {
    if (e.key === LIST_KEY) {
      list = readList();
      emit();
    }
  });

export const watchList = () => list;

/** Star or unstar. Returns "full" when the list is at its limit. A new star gets its own starting point,
    so its changes show from the moment it was starred. */
export function toggleWatch(symbol: string, row?: BoardRow): "on" | "off" | "full" {
  const on = !list.includes(symbol);
  if (on && list.length >= MAX_WATCH) return "full";
  list = on ? [...list, symbol] : list.filter((s) => s !== symbol);
  write(LIST_KEY, list);
  if (on && row) {
    const st = readStore();
    const snap = pickRow(row);
    const now = Date.now();
    st.base = st.base ? { ...st.base, rows: { ...st.base.rows, [symbol]: snap } } : { t: now, rows: { [symbol]: snap } };
    st.last = st.last ? { ...st.last, rows: { ...st.last.rows, [symbol]: snap } } : null;
    write(SEEN_KEY, st);
  }
  emit();
  return on ? "on" : "off";
}

export function useWatch(): string[] {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => list,
    () => [],
  );
}

/* ---------- "since you last looked" ---------- */

export type Seen = { t: number; rows: Record<string, Pick<BoardRow, "ltp" | "bias" | "strength" | "tags" | "ob">> };

/* Two snapshots: `base` is what this visit compares against; `last` is how things looked when the
   tab was last hidden or closed. `last` becomes the new `base` only after a real absence. */
type SeenStore = { base: Seen | null; last: Seen | null };
const valid = (s: Seen | null | undefined): s is Seen => !!s && typeof s.t === "number" && !!s.rows;
const readStore = (): SeenStore => {
  const s = read<Partial<SeenStore>>(SEEN_KEY, {});
  return { base: valid(s.base) ? s.base : null, last: valid(s.last) ? s.last : null };
};

const pickRow = (r: BoardRow): Seen["rows"][string] => ({ ltp: r.ltp, bias: r.bias, strength: r.strength, tags: r.tags, ob: r.ob });

function snapshot(rows: BoardRow[]): Seen {
  const watched = new Set(list);
  const out: Seen = { t: Date.now(), rows: {} };
  for (const r of rows) if (watched.has(r.symbol)) out.rows[r.symbol] = pickRow(r);
  return out;
}

/** The snapshot to compare against now. */
export function readSeen(): Seen | null {
  const s = readStore();
  if (s.last && (!s.base || (Date.now() - s.last.t > STALE_MS && s.last.t > s.base.t))) {
    s.base = s.last;
    write(SEEN_KEY, s);
  }
  return s.base;
}

/** Called when the tab is hidden or closed. */
export function saveSeen(rows: BoardRow[]) {
  const snap = snapshot(rows);
  if (!Object.keys(snap.rows).length) return;
  write(SEEN_KEY, { ...readStore(), last: snap });
}

/** "Mark as seen": compare against right now from here on. */
export function markSeen(rows: BoardRow[]): Seen {
  const snap = snapshot(rows);
  write(SEEN_KEY, { base: snap, last: snap });
  return snap;
}

export type Change = { text: string; tone: "up" | "down" | "liq" | "ob" | "" };

/** "Volume 4.8x" and "Volume 5.1x" are the same tag. */
const tagKind = (t: string) => t.replace(/\s*[\d.]+x$/, "");

const inside = (p: number, ob: BoardRow["ob"]) => !!ob && p >= ob.bottom && p <= ob.top;

/** Plain facts about what moved since the snapshot. Never a call to trade. */
export function changesSince(now: BoardRow, then: Seen["rows"][string] | undefined): Change[] {
  if (!then || typeof then.ltp !== "number" || typeof then.bias !== "string" || !Array.isArray(then.tags)) return [];
  const out: Change[] = [];
  const move = then.ltp ? ((now.ltp - then.ltp) / then.ltp) * 100 : 0;
  if (Math.abs(move) >= 0.1) out.push({ text: `${move > 0 ? "+" : ""}${move.toFixed(1)}%`, tone: move > 0 ? "up" : "down" });
  if (now.bias !== then.bias) out.push({ text: `${then.bias} → ${now.bias}`, tone: now.bias === "bullish" ? "up" : now.bias === "bearish" ? "down" : "" });
  else if (Math.abs(now.strength - then.strength) >= 15) out.push({ text: `strength ${then.strength} → ${now.strength}`, tone: "" });
  if (inside(now.ltp, now.ob) && !inside(then.ltp, then.ob)) out.push({ text: `now in ${now.ob!.kind} OB`, tone: "ob" });
  const was = new Set(then.tags.map(tagKind));
  for (const t of now.tags) if (!was.has(tagKind(t))) out.push({ text: `new: ${t}`, tone: t.includes("sweep") ? "liq" : "" });
  return out.slice(0, 4);
}

/* ---------- live alerts while the tab is open ---------- */

export type Alert = { id: string; symbol: string; text: string; at: number };

/** Events between two consecutive board scans for one stock. Facts only. */
export function liveEvents(prev: BoardRow, next: BoardRow): { key: string; text: string }[] {
  const out: { key: string; text: string }[] = [];
  const px = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  if (prev.bias !== next.bias) out.push({ key: `bias:${next.bias}`, text: `bias ${prev.bias} → ${next.bias}` });
  const sameZone = !!next.ob && !!prev.ob && prev.ob.kind === next.ob.kind && prev.ob.top === next.ob.top && prev.ob.bottom === next.ob.bottom;
  if (sameZone && next.ob && inside(next.ltp, next.ob) && !inside(prev.ltp, next.ob))
    out.push({ key: `ob:${next.ob.kind}:${next.ob.bottom}`, text: `price entered the ${next.ob.kind} order block ${px(next.ob.bottom)}–${px(next.ob.top)}` });
  if (prev.liquidityAbove != null && prev.ltp < prev.liquidityAbove && next.ltp >= prev.liquidityAbove)
    out.push({ key: `la:${prev.liquidityAbove}`, text: `traded through liquidity above at ${px(prev.liquidityAbove)}` });
  if (prev.liquidityBelow != null && prev.ltp > prev.liquidityBelow && next.ltp <= prev.liquidityBelow)
    out.push({ key: `lb:${prev.liquidityBelow}`, text: `traded through liquidity below at ${px(prev.liquidityBelow)}` });
  for (const t of next.tags) if (t.includes("sweep") && !prev.tags.includes(t)) out.push({ key: `tag:${t}`, text: t.toLowerCase() });
  return out;
}

export const alertsWanted = () => read<boolean>(ALERT_KEY, false);
export const setAlertsWanted = (on: boolean) => write(ALERT_KEY, on);

/** Ask once, register the tiny service worker (Android Chrome only shows notifications through one). */
export async function enableNotifications(): Promise<boolean> {
  if (!("Notification" in window)) return false;
  const p = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (p !== "granted") return false;
  if ("serviceWorker" in navigator) await navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  return true;
}

export async function notify(a: Alert) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const title = `${a.symbol} · Nazar`;
  const opts = { body: a.text, tag: `nazar-${a.id}`, icon: "/icon-180.png", data: { url: `/stock/${encodeURIComponent(a.symbol)}` } };
  try {
    const reg =
      "serviceWorker" in navigator && (await navigator.serviceWorker.getRegistration())
        ? await Promise.race([navigator.serviceWorker.ready, new Promise<undefined>((r) => setTimeout(() => r(undefined), 3000))])
        : undefined;
    if (reg) await reg.showNotification(title, opts);
    else new Notification(title, opts);
  } catch {
    /* some browsers refuse page notifications; the on-screen alert still shows */
  }
}
