import { useMemo, useState } from "react";
import type { Board as BoardData, BoardRow } from "./api.ts";
import { industryShort, pct } from "./format.ts";
import { Price, Roll } from "./motion.tsx";
import { Meter, Spark } from "./Spark.tsx";

export type Tab = "bullish" | "bearish" | "strongest" | "choppy";

const TABS: { id: Tab; label: string }[] = [
  { id: "bullish", label: "Bullish" },
  { id: "bearish", label: "Bearish" },
  { id: "strongest", label: "Strongest" },
  { id: "choppy", label: "Choppy" },
];

function pick(rows: BoardRow[], tab: Tab): BoardRow[] {
  switch (tab) {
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

export function Board({
  board, tab, onTab, industry, onClearIndustry, selected, onSelect,
}: {
  board: BoardData; tab: Tab; onTab: (t: Tab) => void;
  industry: string | null; onClearIndustry: () => void;
  selected: string | null; onSelect: (s: string) => void;
}) {
  const [q, setQ] = useState("");
  const query = q.trim().toUpperCase();
  const counts = useMemo(
    () => ({ bullish: board.breadth.bullish, bearish: board.breadth.bearish, strongest: Math.min(20, board.rows.length), choppy: board.breadth.choppy }),
    [board],
  );
  const rows = useMemo(() => {
    let rs = board.rows;
    if (industry) rs = rs.filter((r) => r.industry === industry);
    if (query) return rs.filter((r) => r.symbol.includes(query) || r.name.toUpperCase().includes(query)).sort((a, b) => b.strength - a.strength);
    return pick(rs, tab);
  }, [board, tab, industry, query]);

  return (
    <section className="panel board" aria-label="Stock boards">
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id && !query} className={`tab ${t.id}`} onClick={() => { onTab(t.id); setQ(""); }}>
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
      </div>
      <div className="rows-head" aria-hidden="true">
        <span>#</span><span>Stock</span><span>Today</span><span className="r">Price</span><span className="r">Strength</span>
      </div>
      <ol className="rows" key={`${tab}:${industry ?? ""}:${query ? "q" : ""}`}>
        {rows.map((r, i) => (
          <li key={r.symbol} style={{ ["--i" as string]: Math.min(i, 14) }}>
            <button className={`row ${r.symbol === selected ? "sel" : ""}`} onClick={() => onSelect(r.symbol)}>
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
              {r.tags.length > 0 && (
                <span className="tags">
                  {r.tags.slice(0, 3).map((t) => (
                    <span key={t} className={`tag ${tagTone(t)}`}>{t}</span>
                  ))}
                </span>
              )}
            </button>
          </li>
        ))}
        {!rows.length && <li className="empty">{query ? `No F&O stock matches “${q}”.` : "Nothing on this board right now."}</li>}
      </ol>
    </section>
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
