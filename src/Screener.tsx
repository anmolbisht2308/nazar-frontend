import { useEffect, useMemo, useState } from "react";
import type { Board as BoardData, BoardRow } from "./api.ts";
import { RowTags, StockRow } from "./Board.tsx";
import { industryShort } from "./format.ts";
import { activeCount, EMPTY, fromQuery, nearDistance, PRESETS, presetBySlug, presetFor, saveQuery, savedQuery, screen, screenerPath, SIGNALS, toQuery, type Filters, type Near, type Signal, type Sort } from "./screen.ts";
import { useWatch } from "./watch.ts";

/* Filters over all F&O stocks, worked out on the board the app already polls. Shareable by link. */

const RVOL = [0, 1.5, 2, 3];
const MOVES: { label: string; min: number | null; max: number | null }[] = [
  { label: "Any", min: null, max: null },
  { label: "Up 1%+", min: 1, max: null },
  { label: "Up 2%+", min: 2, max: null },
  { label: "Down 1%+", min: null, max: -1 },
  { label: "Down 2%+", min: null, max: -2 },
];
const NEARS: { id: Near; label: string }[] = [
  { id: "", label: "Any" },
  { id: "support", label: "Support" },
  { id: "resistance", label: "Resistance" },
  { id: "bull-ob", label: "Bull OB" },
  { id: "bear-ob", label: "Bear OB" },
];
const SORTS: { id: Sort; label: string }[] = [
  { id: "strength", label: "Strength" },
  { id: "chg", label: "Today's move" },
  { id: "rvol", label: "Relative volume" },
  { id: "near", label: "Nearest level" },
];

/** Filters from the address bar: /screener/<preset> or /screener?…; otherwise the last screen you used. */
function initial(): Filters {
  const slug = location.pathname.match(/^\/screener\/([a-z0-9-]+)/)?.[1];
  const preset = slug ? presetBySlug(slug) : undefined;
  if (preset) return fromQuery(preset.q);
  if (location.search.length > 1) return fromQuery(location.search);
  const saved = savedQuery();
  return saved ? fromQuery(saved) : { ...EMPTY };
}

const pctText = (n: number) => `${n < 0.05 ? "<0.05" : n.toFixed(n < 1 ? 2 : 1)}%`;
const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** One fact about why a row is here, for the near filter. */
function why(r: BoardRow, f: Filters) {
  if (nearDistance(r, f.near) == null || r.support == null || r.resistance == null) return null;
  if (f.near === "support") return <span className="tag up">{pctText(((r.ltp - r.support) / r.ltp) * 100)} above support {money(r.support)}</span>;
  if (f.near === "resistance") return <span className="tag down">{pctText(((r.resistance - r.ltp) / r.ltp) * 100)} below resistance {money(r.resistance)}</span>;
  return null;
}

export function Screener({ board, selected, onSelect, onBack }: { board: BoardData; selected: string | null; onSelect: (s: string) => void; onBack: () => void }) {
  const [f, setF] = useState<Filters>(initial);
  const [open, setOpen] = useState(false); // presets cover most screens; filters open on demand
  const [copied, setCopied] = useState(false);
  const mine = useWatch();
  const starred = useMemo(() => new Set(mine), [mine]);
  const rows = useMemo(() => screen(board.rows, f), [board, f]);
  const sectors = useMemo(() => [...new Set(board.rows.map((r) => r.industry))].sort(), [board]);
  const preset = presetFor(f);
  const n = activeCount(f);

  // A shared link may name a sector that doesn't exist (typo, old name): ignore it rather than show nothing.
  useEffect(() => {
    if (f.sector && sectors.length && !sectors.includes(f.sector)) setF((x) => ({ ...x, sector: null }));
  }, [f.sector, sectors]);

  // Keep the address shareable and remember this screen for next time.
  useEffect(() => {
    const q = toQuery(f);
    saveQuery(q);
    if (!location.pathname.startsWith("/screener")) return; // a stock was opened from here; leave its URL alone
    // keep campaign tags (utm_*) a shared link arrived with, so visit counting still sees them
    const utm = [...new URLSearchParams(location.search)].filter(([k]) => k.startsWith("utm_"));
    const path = screenerPath(f);
    const extra = new URLSearchParams(utm).toString();
    history.replaceState(null, "", extra ? `${path}${path.includes("?") ? "&" : "?"}${extra}` : path);
    document.title = preset ? `${preset.title} | Nazar` : "Free NSE F&O Stock Screener: Order Blocks, Volume & Liquidity | Nazar";
  }, [f, preset]);

  const set = (p: Partial<Filters>) => setF((x) => ({ ...x, ...p }));
  const toggle = <T,>(xs: T[], x: T) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);
  const move = MOVES.find((m) => m.min === f.minChg && m.max === f.maxChg);

  const share = async () => {
    const url = location.origin + screenerPath(f); // the screen, even when a stock is open beside it
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) await navigator.share({ title: preset ? preset.title : "Nazar screener", url });
      else {
        await navigator.clipboard.writeText(url);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    } catch {
      /* cancelled */
    }
  };

  return (
    <section className="panel board screener" aria-labelledby="scr-title">
      <header className="scr-head">
        <button type="button" className="scr-back" onClick={onBack} aria-label="Back to boards" data-focus="screener">
          <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M12 4l-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <div className="scr-title">
          <h2 id="scr-title">{preset ? preset.name : "Screener"}</h2>
          <p className="muted" aria-live="polite">
            {rows.length} of {board.rows.length} F&amp;O stocks
          </p>
        </div>
        <button type="button" className="chip-filter" onClick={share}>{copied ? "Link copied" : "Share"}</button>
      </header>

      <div className="scr-presets" role="group" aria-label="Ready-made screens">
        {PRESETS.map((p) => (
          <button key={p.slug} type="button" className="scr-chip" aria-pressed={preset?.slug === p.slug} onClick={() => setF(fromQuery(p.q))} title={p.explain}>
            {p.name}
          </button>
        ))}
      </div>
      {preset && <p className="scr-explain muted">{preset.explain}</p>}

      <div className="scr-bar">
        <button type="button" className="chip-filter" aria-expanded={open} aria-controls={open ? "scr-filters" : undefined} onClick={() => setOpen((o) => !o)}>
          Filters{n ? ` · ${n}` : ""} <span aria-hidden="true">{open ? "▴" : "▾"}</span>
        </button>
        {n > 0 && <button type="button" className="linkish" onClick={() => setF({ ...EMPTY })}>Clear</button>}
        <label className="scr-sort">
          <span className="muted">Sort</span>
          <select value={f.sort} onChange={(e) => set({ sort: e.target.value as Sort })}>
            {SORTS.filter((s) => s.id !== "near" || f.near === "support" || f.near === "resistance").map((s) => (
              <option key={s.id} value={s.id}>{s.label}</option>
            ))}
          </select>
        </label>
      </div>

      {open && (
        <div id="scr-filters" className="scr-filters">
          <fieldset>
            <legend>Bias</legend>
            <div className="scr-row">
              {(["bullish", "bearish", "choppy"] as const).map((b) => (
                <button key={b} type="button" className={`scr-chip ${b}`} aria-pressed={f.bias.includes(b)} onClick={() => set({ bias: toggle(f.bias, b) })}>{b}</button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Today's move</legend>
            <div className="seg">
              {MOVES.map((m) => (
                <button key={m.label} type="button" className={move === m ? "on" : ""} aria-pressed={move === m} onClick={() => set({ minChg: m.min, maxChg: m.max })}>{m.label}</button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Relative volume</legend>
            <div className="seg">
              {RVOL.map((v) => (
                <button key={v} type="button" className={f.minRvol === v ? "on" : ""} aria-pressed={f.minRvol === v} onClick={() => set({ minRvol: v })}>{v ? `${v}x+` : "Any"}</button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>
              <label htmlFor="scr-strength">Strength at least <b>{f.minStrength}</b></label>
            </legend>
            <input id="scr-strength" type="range" min={0} max={100} step={5} value={f.minStrength} onChange={(e) => set({ minStrength: Number(e.target.value) })} />
          </fieldset>
          <fieldset>
            <legend>Signals (all of)</legend>
            <div className="scr-row">
              {SIGNALS.map((s) => (
                <button key={s.id} type="button" className="scr-chip" aria-pressed={f.signals.includes(s.id)} onClick={() => set({ signals: toggle<Signal>(f.signals, s.id) })}>{s.label}</button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Price near</legend>
            <div className="scr-row">
              <div className="seg">
                {NEARS.map((x) => (
                  <button key={x.id || "any"} type="button" className={f.near === x.id ? "on" : ""} aria-pressed={f.near === x.id} onClick={() => set({ near: x.id, sort: x.id === "support" || x.id === "resistance" ? "near" : f.sort === "near" ? "strength" : f.sort })}>{x.label}</button>
                ))}
              </div>
              {(f.near === "support" || f.near === "resistance") && (
                <label className="scr-sort">
                  <span className="muted">in the {f.near === "support" ? "bottom" : "top"}</span>
                  <select value={f.nearPct} onChange={(e) => set({ nearPct: Number(e.target.value) })} aria-label="Share of the support–resistance range">
                    {[...new Set([10, 15, 25, 33, f.nearPct])].sort((a, b) => a - b).map((p) => (
                      <option key={p} value={p}>{p}%</option>
                    ))}
                  </select>
                  <span className="muted">of its S–R range</span>
                </label>
              )}
            </div>
          </fieldset>
          <fieldset>
            <legend><label htmlFor="scr-sector">Sector</label></legend>
            <select id="scr-sector" value={f.sector ?? ""} onChange={(e) => set({ sector: e.target.value || null })}>
              <option value="">All sectors</option>
              {sectors.map((s) => (
                <option key={s} value={s}>{industryShort(s)}</option>
              ))}
            </select>
          </fieldset>
        </div>
      )}

      <div className="rows-head" aria-hidden="true">
        <span>★</span><span>Stock</span><span>Today</span><span className="r">Price</span><span className="r">Strength</span>
      </div>
      <ol className="rows" key={toQuery(f)}>
        {rows.map((r, i) => (
          <StockRow key={r.symbol} r={r} i={i} selected={r.symbol === selected} starred={starred.has(r.symbol)} onSelect={onSelect}>
            <RowTags r={r} extra={why(r, f)} />
          </StockRow>
        ))}
        {!rows.length && (
          <li className="empty">
            No F&amp;O stock matches these filters right now.{" "}
            {n > 0 && <button type="button" className="linkish" onClick={() => setF({ ...EMPTY })}>Clear filters</button>}
          </li>
        )}
      </ol>
      <p className="fineprint scr-fine">Matches come from Nazar's fixed rules on delayed Yahoo prices. They are filters, not recommendations.</p>
    </section>
  );
}
