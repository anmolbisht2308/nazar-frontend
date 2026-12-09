import { useMemo, useRef, useState, type ReactNode } from "react";
import type { Board as BoardData, BoardRow } from "./api.ts";
import { industryShort, pct } from "./format.ts";
import { Price, Roll } from "./motion.tsx";
import { Meter, Spark } from "./Spark.tsx";
import { changesSince, MAX_WATCH, toggleWatch, useWatch, type Seen } from "./watch.ts";

export type Tab = "mine" | "bullish" | "bearish" | "strongest" | "choppy";

const TABS: { id: Tab; label: string }[] = [
  { id: "mine", label: "Mine" },
  { id: "bullish", label: "Bullish" },
  { id: "bearish", label: "Bearish" },
  { id: "strongest", label: "Strongest" },
  { id: "choppy", label: "Choppy" },
];

function pick(rows: BoardRow[], tab: Tab, mine: string[]): BoardRow[] {
  switch (tab) {
    case "mine": {
      const by = new Map(rows.map((r) => [r.symbol, r]));
      return mine.map((s) => by.get(s)).filter((r): r is BoardRow => !!r);
    }
    case "bullish":
      return rows.filter((r) => r.bias === "bullish").sort((a, b) => b.score - a.score);
    case "bearish":
      return rows.filter((r) => r.bias === "bearish").sort((a, b) => a.score - b.score);
    case "strongest":
      return [...rows].sort((a, b) => b.strength - a.strength).slice(0, 20);
    case "choppy":
      return rows.filter((r) => r.bias === "choppy").sort((a, b) => a.strength - b.strength);
  }
}

const seenAt = (t: number) => {
  const d = new Date(t);
  const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
  const day = (x: Date) => x.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });
  if (day(d) === day(new Date())) return time;
  if (day(d) === day(new Date(Date.now() - 86_400_000))) return `yesterday ${time}`;
  return `${d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}, ${time}`;
};

export function Star({ symbol, on, row, className = "" }: { symbol: string; on: boolean; row?: BoardRow; className?: string }) {
  const [full, setFull] = useState(false);
  const self = useRef<HTMLButtonElement>(null);
  const click = () => {
    // Unstarring inside the Mine list removes this row: hand keyboard focus to the neighbour first.
    const li = self.current?.closest("li");
    const next = on && li?.closest(".rows.mine") ? ((li.nextElementSibling ?? li.previousElementSibling)?.querySelector(".star") as HTMLElement | null) : null;
    const r = toggleWatch(symbol, row);
    if (r === "full") {
      setFull(true);
      setTimeout(() => setFull(false), 3000);
    } else next?.focus();
  };
  return (
    <button
      ref={self}
      type="button"
      className={`star ${on ? "on" : ""} ${className}`}
      aria-pressed={on}
      aria-label={full ? `My stocks is full (${MAX_WATCH}). Remove one first.` : on ? `Remove ${symbol} from My stocks` : `Add ${symbol} to My stocks`}
      title={full ? `My stocks is full (${MAX_WATCH}). Remove one first.` : on ? "Remove from My stocks" : "Add to My stocks"}
      onClick={click}
    >
      {full && <span className="star-full" role="status">Full: {MAX_WATCH} max</span>}
      <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true">
        <path d="M10 2.6l2.2 4.6 5 .7-3.6 3.5.9 5L10 14l-4.5 2.4.9-5L2.8 7.9l5-.7z" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

export function Board({
  board, tab, onTab, industry, onClearIndustry, selected, onSelect, seen, onMarkSeen, alertsOn, onToggleAlerts, onOpenScreener,
}: {
  board: BoardData; tab: Tab; onTab: (t: Tab) => void;
  industry: string | null; onClearIndustry: () => void;
  selected: string | null; onSelect: (s: string) => void;
  seen: Seen | null; onMarkSeen: () => void;
  alertsOn: boolean; onToggleAlerts: () => void;
  onOpenScreener: () => void;
}) {
  const [q, setQ] = useState("");
  const query = q.trim().toUpperCase();
  const mine = useWatch();
  const starred = useMemo(() => new Set(mine), [mine]);
  // "Mine" shows only once something is starred; if the last star goes, fall back to Bullish.
  const view: Tab = tab === "mine" && !mine.length ? "bullish" : tab;
  const tabs = mine.length ? TABS : TABS.filter((t) => t.id !== "mine");
  const present = useMemo(() => mine.filter((s) => board.rows.some((r) => r.symbol === s)).length, [mine, board]);
  const counts = useMemo(
    () => ({ mine: present, bullish: board.breadth.bullish, bearish: board.breadth.bearish, strongest: Math.min(20, board.rows.length), choppy: board.breadth.choppy }),
    [board, present],
  );
  const rows = useMemo(() => {
    let rs = board.rows;
    if (industry) rs = rs.filter((r) => r.industry === industry);
    if (query) return rs.filter((r) => r.symbol.includes(query) || r.name.toUpperCase().includes(query)).sort((a, b) => b.strength - a.strength);
    return pick(rs, view, mine);
  }, [board, view, industry, query, mine]);
  const showChanges = view === "mine" && !query;

  return (
    <section className="panel board" aria-label="Stock boards">
      <div className={`tabs n${tabs.length}`} role="tablist">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={view === t.id && !query} className={`tab ${t.id}`} onClick={() => { onTab(t.id); setQ(""); }}>
            {t.label}
            <span className="tab-count"><Roll value={counts[t.id]} from0 /></span>
          </button>
        ))}
      </div>
      <div className="board-tools">
        <label className="search">
          <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="M13 13l4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find any F&O stock" aria-label="Find a stock" spellCheck={false} autoCapitalize="characters" />
        </label>
        {industry && (
          <button className="chip-filter" onClick={onClearIndustry} title="Show all sectors">
            {industryShort(industry)} <span aria-hidden="true">×</span>
          </button>
        )}
        <button type="button" className="chip-filter screener-open" onClick={onOpenScreener} title="Filter all F&O stocks" data-focus="board">
          <svg viewBox="0 0 20 20" width="13" height="13" aria-hidden="true"><path d="M3 5h14l-5.5 6.5V16l-3 1.5v-6z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
          Screener
        </button>
      </div>
      {showChanges && (
        <div className="mine-bar">
          <span className="muted">{seen ? <>Changes since you last looked, <b>{seenAt(seen.t)}</b></> : "Changes since your last visit will show here."}</span>
          <span className="mine-actions">
            {seen && <button type="button" className="linkish" onClick={onMarkSeen}>Mark as seen</button>}
            <button type="button" className={`alert-toggle ${alertsOn ? "on" : ""}`} aria-pressed={alertsOn} onClick={onToggleAlerts} title="Alerts work while Nazar is open in a tab">
              <svg viewBox="0 0 20 20" width="13" height="13" aria-hidden="true"><path d="M5 8a5 5 0 0 1 10 0c0 5 2 6 2 6H3s2-1 2-6M8.5 17a1.7 1.7 0 0 0 3 0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
              Alerts {alertsOn ? "on" : "off"}
            </button>
          </span>
        </div>
      )}
      <div className="rows-head" aria-hidden="true">
        <span>★</span><span>Stock</span><span>Today</span><span className="r">Price</span><span className="r">Strength</span>
      </div>
      <ol className={`rows ${view === "mine" ? "mine" : ""}`} key={`${view}:${industry ?? ""}:${query ? "q" : ""}`}>
        {rows.map((r, i) => {
          const changes = showChanges ? changesSince(r, seen?.rows[r.symbol]) : [];
          return (
          <StockRow key={r.symbol} r={r} i={i} selected={r.symbol === selected} starred={starred.has(r.symbol)} onSelect={onSelect}>
              {showChanges ? (
                changes.length > 0 && (
                  <span className="tags changes">
                    <span className="sr-only">Since you last looked:</span>
                    {changes.map((c) => (
                      <span key={c.text} className={`tag ${c.tone}`}>{c.text}</span>
                    ))}
                  </span>
                )
              ) : (
                <RowTags r={r} />
              )}
          </StockRow>
          );
        })}
        {!rows.length && <li className="empty">{query ? `No F&O stock matches “${q}”.` : "Nothing on this board right now."}</li>}
      </ol>
    </section>
  );
}

/** One stock in a list: star, symbol, today's line, price, strength, and a line of chips below. */
export function StockRow({ r, i, selected, starred, onSelect, children }: { r: BoardRow; i: number; selected: boolean; starred: boolean; onSelect: (s: string) => void; children?: ReactNode }) {
  return (
    <li style={{ ["--i" as string]: Math.min(i, 14) }}>
      <Star symbol={r.symbol} on={starred} row={r} />
      <button className={`row ${selected ? "sel" : ""}`} onClick={() => onSelect(r.symbol)}>
        <span className="rank">{String(i + 1).padStart(2, "0")}</span>
        <span className="sym">
          <b>{r.symbol}</b>
          <small>{industryShort(r.industry)}</small>
        </span>
        <Spark data={r.spark} up={r.chgPct >= 0} />
        <span className="px">
          <Price value={r.ltp} />
          <small className={r.chgPct > 0 ? "up" : r.chgPct < 0 ? "down" : ""}>{pct(r.chgPct)}</small>
        </span>
        <Meter value={r.strength} bias={r.bias} />
        {children}
      </button>
    </li>
  );
}

export function RowTags({ r, extra }: { r: BoardRow; extra?: ReactNode }) {
  if (!r.tags.length && !extra) return null;
  return (
    <span className="tags">
      {extra}
      {r.tags.slice(0, 3).map((t) => (
        <span key={t} className={`tag ${tagTone(t)}`}>{t}</span>
      ))}
    </span>
  );
}

function tagTone(t: string) {
  if (t.startsWith("At order")) return "ob";
  if (t.includes("sweep")) return "liq";
  if (t.startsWith("Volume")) return "vol";
  if (t.endsWith("up")) return "up";
  if (t.endsWith("down")) return "down";
  return "";
}
