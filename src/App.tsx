import { useCallback, useEffect, useMemo, useState } from "react";
import { getJSON, type Board as BoardData } from "./api.ts";
import { Board, type Tab } from "./Board.tsx";
import { Flow } from "./Flow.tsx";
import { Funds } from "./Funds.tsx";
import { ago, istClock, pct } from "./format.ts";
import { Price, Roll, Tape } from "./motion.tsx";
import { SectorMap } from "./SectorMap.tsx";
import { Sectors } from "./Sectors.tsx";
import { Spark } from "./Spark.tsx";
import { Stock } from "./Stock.tsx";
import { pathFor, readRoute, titleFor, type View } from "./route.ts";

const start = readRoute();

export default function App() {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [selected, setSelected] = useState<string | null>(start.symbol);
  const [tab, setTab] = useState<Tab>("bullish");
  const [industry, setIndustry] = useState<string | null>(null);
  const [view, setView] = useState<View>(start.view);

  // Old #hash links (#RELIANCE, #flow, #funds/1-2) move to real paths once, so every view has one crawlable URL.
  useEffect(() => {
    if (location.hash && !location.hash.startsWith("#funds/")) history.replaceState(null, "", start.view === "funds" ? "/funds" : pathFor(start.view, start.symbol));
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let ctrl: AbortController | undefined;
    const load = async () => {
      clearTimeout(timer);
      ctrl?.abort();
      ctrl = new AbortController();
      try {
        const b = await getJSON<BoardData>("/api/board", ctrl.signal);
        setBoard(b);
        setErr(null);
        timer = setTimeout(load, b.market.state === "closed" ? 5 * 60_000 : 30_000);
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setErr((e as Error).message);
        timer = setTimeout(load, 15_000);
      }
    };
    load();
    const onVis = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearTimeout(timer);
      ctrl?.abort();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  useEffect(() => {
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, []);

  const rowsBySymbol = useMemo(() => new Map(board?.rows.map((r) => [r.symbol, r]) ?? []), [board]);
  const linkable = useMemo(() => new Set(rowsBySymbol.keys()), [rowsBySymbol]);
  const active = selected && (rowsBySymbol.size === 0 || rowsBySymbol.has(selected)) ? selected : board?.rows[0]?.symbol ?? null;

  const select = useCallback((s: string) => {
    setSelected(s);
    history.replaceState(null, "", pathFor("chart", s));
    setView("chart");
    if (matchMedia("(max-width: 899px)").matches) window.scrollTo({ top: 0 });
  }, []);

  const pickIndustry = useCallback((s: string | null) => {
    setIndustry(s);
    if (s) setView("board");
  }, []);

  const showView = useCallback((v: View) => {
    setView(v);
    if (v === "funds") { if (!location.pathname.startsWith("/funds")) history.replaceState(null, "", "/funds"); }
    else history.replaceState(null, "", pathFor(v === "board" && selected ? "chart" : v, selected));
  }, [selected]);

  const live = board?.market.state === "open" || board?.market.state === "pre-open";

  useEffect(() => {
    document.title = titleFor(view, view === "chart" || view === "board" ? selected : null, selected ? rowsBySymbol.get(selected)?.name : undefined);
  }, [view, selected, rowsBySymbol]);

  return (
    <div className={`app view-${view}`}>
      <header className="top">
        <a className="brand" href="/" aria-label="Nazar home">
          <img src="/icon.svg" width="28" height="28" alt="" />
          <span>Nazar</span>
        </a>
        <div className="modes" role="tablist" aria-label="View">
          <button role="tab" aria-selected={view !== "flow" && view !== "map" && view !== "funds"} className={view !== "flow" && view !== "map" && view !== "funds" ? "on" : ""} onClick={() => showView("board")}>Scanner</button>
          <button role="tab" aria-selected={view === "flow"} className={view === "flow" ? "on" : ""} onClick={() => showView("flow")}>Flow</button>
          <button role="tab" aria-selected={view === "map"} className={view === "map" ? "on" : ""} onClick={() => showView("map")}>Sectors</button>
          <button role="tab" aria-selected={view === "funds"} className={view === "funds" ? "on" : ""} onClick={() => showView("funds")}>Funds</button>
        </div>
        <div className="indices">
          {board?.indices.map((i) => (
            <div key={i.id} className="index">
              <span className="index-name">{i.name}</span>
              <Price value={i.price} className="index-px" />
              <span className={i.id === "INDIAVIX" ? "muted" : i.chgPct >= 0 ? "up" : "down"}>{pct(i.chgPct)}</span>
              <Spark data={i.spark} up={i.id === "INDIAVIX" ? i.chgPct < 0 : i.chgPct >= 0} w={56} h={18} />
            </div>
          ))}
        </div>
        {board && (
          <div className="breadth" title={`${board.breadth.bullish} bullish · ${board.breadth.choppy} choppy · ${board.breadth.bearish} bearish`}>
            <span className="breadth-bar" aria-hidden="true">
              <span className="b-bull" style={{ flex: board.breadth.bullish }} />
              <span className="b-chop" style={{ flex: board.breadth.choppy }} />
              <span className="b-bear" style={{ flex: board.breadth.bearish }} />
            </span>
            <span className="small">
              <span className="up"><Roll value={board.breadth.adv} from0 /> up</span> · <span className="down"><Roll value={board.breadth.dec} from0 /> down</span>
            </span>
          </div>
        )}
        <div className={`status ${board?.market.state ?? ""}`}>
          <span className="dot" aria-hidden="true" />
          <span>
            {board ? board.market.label : "Connecting"}
            <small>{board ? `${istClock(now)} IST · updated ${ago(board.updatedAt, now)}` : " "}</small>
          </span>
        </div>
      </header>

      {board && <Tape rows={board.rows} market={board.market} onSelect={select} />}

      {err && <p className="error-bar">{err}{board ? " Showing the last good scan." : ""}</p>}

      {view === "funds" ? (
        <main className="funds-main">
          <Funds linkable={linkable} onSelect={select} />
        </main>
      ) : !board ? (
        <main className="loading">
          <div className="candle-load" aria-hidden="true">
            {[1, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1].map((up, i) => (
              <span key={i} className={up ? "c-up" : "c-dn"} style={{ animationDelay: `${i * 120}ms`, ["--h" as string]: `${14 + ((i * 7) % 5) * 6}px`, ["--y" as string]: `${-i * 2.2}px` }} />
            ))}
          </div>
          <p>Scanning every F&amp;O stock for order blocks and liquidity…</p>
          <p className="muted small">The first scan takes about 15 seconds.</p>
        </main>
      ) : view === "map" ? (
        <main className="smap-main">
          <SectorMap board={board} onSelect={select} onShowBoard={(ind) => { setIndustry(ind); showView("board"); }} />
        </main>
      ) : view === "flow" ? (
        <main className="flow-main">
          <Flow board={board} onSelect={select} />
        </main>
      ) : (
        <main className="grid">
          <div className="col-board">
            <Board board={board} tab={tab} onTab={setTab} industry={industry} onClearIndustry={() => setIndustry(null)} selected={active} onSelect={select} />
          </div>
          <div className="col-stock">{active && <Stock symbol={active} row={rowsBySymbol.get(active)} live={!!live} />}</div>
          <div className="col-sectors">
            <Sectors sectors={board.sectors} active={industry} onPick={pickIndustry} />
            <p className="fineprint">
              Prices from Yahoo Finance (free; can lag or skip a candle). Order blocks, liquidity and scores come from fixed rules on 5-minute candles. A research aid for personal use, not investment advice.
            </p>
          </div>
        </main>
      )}

      <nav className="tabbar" aria-label="Sections">
        {(["board", "flow", "chart", "map", "funds"] as View[]).map((v) => (
          <button key={v} className={view === v ? "on" : ""} onClick={() => showView(v)}>
            {v === "board" ? "Boards" : v === "flow" ? "Flow" : v === "chart" ? (active ?? "Chart") : v === "funds" ? "Funds" : "Sectors"}
          </button>
        ))}
      </nav>
    </div>
  );
}
