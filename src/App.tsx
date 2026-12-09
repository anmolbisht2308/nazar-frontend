import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getJSON, type Board as BoardData } from "./api.ts";
import { Board, type Tab } from "./Board.tsx";
import { Flow } from "./Flow.tsx";
import { Funds } from "./Funds.tsx";
import { ago, istClock, pct } from "./format.ts";
import { Price, Roll, Tape } from "./motion.tsx";
import { SectorMap } from "./SectorMap.tsx";
import { Sectors } from "./Sectors.tsx";
import { Screener } from "./Screener.tsx";
import { fromQuery, presetBySlug, saveList, savedList, savedQuery, screenerPath } from "./screen.ts";
import { Spark } from "./Spark.tsx";
import { Stock } from "./Stock.tsx";
import { pathFor, readRoute, titleFor, type View } from "./route.ts";
import { alertsWanted, enableNotifications, liveEvents, markSeen as markAllSeen, notify, readSeen, saveSeen, setAlertsWanted, STALE_MS, useWatch, watchList, type Alert, type Seen } from "./watch.ts";

const REPEAT_MS = 15 * 60_000; // the same event on the same stock alerts again only after this
const RESYNC_MS = 3 * 60_000; // scans further apart than this (phone asleep, tab frozen): don't alert on the jump
const TOAST_MS = 12_000;

const start = readRoute();

export default function App() {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [selected, setSelected] = useState<string | null>(start.symbol);
  const [tab, setTab] = useState<Tab>(() => (watchList().length ? "mine" : "bullish"));
  const [seen, setSeen] = useState<Seen | null>(() => readSeen());
  const [alertsOn, setAlertsOn] = useState(() => alertsWanted());
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const latest = useRef<BoardData | null>(null);
  const fired = useRef(new Map<string, number>());
  const mine = useWatch();
  const [industry, setIndustry] = useState<string | null>(null);
  const [view, setView] = useState<View>(start.view);
  // Which list sits beside the chart: the boards or the screener.
  const [list, setList] = useState<"board" | "screen">(() => (start.view === "screen" ? "screen" : start.view === "chart" ? savedList() : "board"));
  const listChanged = useRef(false);
  // Remember the list, and hand keyboard focus to the panel that just replaced the button you pressed.
  useEffect(() => {
    saveList(list);
    if (!listChanged.current) {
      listChanged.current = true;
      return;
    }
    (document.querySelector(`[data-focus="${list === "screen" ? "screener" : "board"}"]`) as HTMLElement | null)?.focus();
  }, [list]);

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

  // Snapshot the watched stocks when the tab is hidden or closed; a long absence moves the baseline up.
  useEffect(() => {
    let hiddenAt = 0;
    const save = () => latest.current && saveSeen(latest.current.rows);
    const onVis = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        save();
      } else if (hiddenAt && Date.now() - hiddenAt > STALE_MS) setSeen(readSeen());
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", save);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", save);
    };
  }, []);

  // Live alerts for starred stocks, worked out from the board the app already polls (no extra requests).
  useEffect(() => {
    const prev = latest.current;
    latest.current = board;
    if (!board || !prev || prev.updatedAt === board.updatedAt || !alertsOn) return;
    if (board.updatedAt - prev.updatedAt > RESYNC_MS) return; // coming back after a long gap is a catch-up, not news
    const before = new Map(prev.rows.map((r) => [r.symbol, r]));
    const fresh: Alert[] = [];
    for (const s of watchList()) {
      const a = before.get(s);
      const b = board.rows.find((r) => r.symbol === s);
      if (!a || !b) continue;
      for (const e of liveEvents(a, b)) {
        const key = `${s}:${e.key}`;
        const last = fired.current.get(key);
        if (last && board.updatedAt - last < REPEAT_MS) continue;
        fired.current.set(key, board.updatedAt);
        fresh.push({ id: `${key}:${board.updatedAt}`, symbol: s, text: e.text, at: board.updatedAt });
      }
    }
    if (!fresh.length) return;
    // On screen it's a toast; a phone notification only when Nazar isn't the page in front.
    if (document.hidden) fresh.forEach((a) => void notify(a));
    setAlerts((xs) => [...fresh, ...xs].slice(0, 4));
    const ids = new Set(fresh.map((a) => a.id));
    setTimeout(() => setAlerts((xs) => xs.filter((x) => !ids.has(x.id))), TOAST_MS);
  }, [board, alertsOn]);

  // A starred stock gets its own starting point; pick it up. If the last star goes, leave the Mine tab.
  useEffect(() => {
    setSeen(readSeen());
    if (!mine.length) setTab((t) => (t === "mine" ? "bullish" : t));
  }, [mine]);

  const toggleAlerts = useCallback(async () => {
    const on = !alertsOn;
    setAlertsOn(on);
    setAlertsWanted(on);
    if (on) await enableNotifications(); // if refused, alerts still show on screen
  }, [alertsOn]);

  const markSeen = useCallback(() => {
    if (board) setSeen(markAllSeen(board.rows));
  }, [board]);

  const rowsBySymbol = useMemo(() => new Map(board?.rows.map((r) => [r.symbol, r]) ?? []), [board]);
  const linkable = useMemo(() => new Set(rowsBySymbol.keys()), [rowsBySymbol]);
  const active = selected && (rowsBySymbol.size === 0 || rowsBySymbol.has(selected)) ? selected : board?.rows[0]?.symbol ?? null;

  const select = useCallback((s: string) => {
    setSelected(s);
    history.replaceState(null, "", pathFor("chart", s));
    setView("chart");
    if (matchMedia("(max-width: 899px)").matches) window.scrollTo({ top: 0 });
  }, []);

  // Tapping a notification while Nazar is open switches to that stock without a reload.
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onMsg = (e: MessageEvent) => {
      const m = e.data as { type?: string; path?: string } | null;
      const sym = m?.type === "nazar-open" && m.path?.startsWith("/stock/") ? decodeURIComponent(m.path.slice(7)) : null;
      if (sym) select(sym);
    };
    navigator.serviceWorker.addEventListener("message", onMsg);
    return () => navigator.serviceWorker.removeEventListener("message", onMsg);
  }, [select]);

  const pickIndustry = useCallback((s: string | null) => {
    setIndustry(s);
    if (!s) return;
    setView("board");
    setList("board"); // the sector filter belongs to the boards, so show them
    if (location.pathname.startsWith("/screener")) history.replaceState(null, "", "/");
  }, []);

  const showView = useCallback((v: View) => {
    setView(v);
    if (v === "board") setList("board");
    if (v === "screen") {
      setList("screen");
      const q = savedQuery();
      if (!location.pathname.startsWith("/screener")) history.replaceState(null, "", q ? screenerPath(fromQuery(q)) : "/screener");
      return;
    }
    if (v === "funds") { if (!location.pathname.startsWith("/funds")) history.replaceState(null, "", "/funds"); }
    else history.replaceState(null, "", pathFor(v === "board" && selected ? "chart" : v, selected));
  }, [selected]);

  const live = board?.market.state === "open" || board?.market.state === "pre-open";

  useEffect(() => {
    if (view === "screen") {
      const p = presetBySlug(location.pathname.split("/")[2] ?? "");
      document.title = p ? `${p.title} | Nazar` : titleFor("screen", null);
      return;
    }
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
          <button role="tab" aria-selected={(view === "board" || view === "chart") && list === "board"} className={(view === "board" || view === "chart") && list === "board" ? "on" : ""} onClick={() => showView("board")}>Scanner</button>
          <button role="tab" aria-selected={view === "screen" || (view === "chart" && list === "screen")} className={view === "screen" || (view === "chart" && list === "screen") ? "on" : ""} onClick={() => showView("screen")}>Screener</button>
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
            {list === "screen" ? (
              <Screener board={board} selected={active} onSelect={select} onBack={() => showView("board")} />
            ) : (
              <Board board={board} tab={tab} onTab={setTab} industry={industry} onClearIndustry={() => setIndustry(null)} selected={active} onSelect={select} seen={seen} onMarkSeen={markSeen} alertsOn={alertsOn} onToggleAlerts={toggleAlerts} onOpenScreener={() => showView("screen")} />
            )}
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

      <div className="alerts-stack" role="status" aria-live="polite">
        {alerts.map((a) => (
          <button key={a.id} type="button" className="alert-toast" onClick={() => { select(a.symbol); setAlerts((xs) => xs.filter((x) => x.id !== a.id)); }}>
            <b>{a.symbol}</b> {a.text}
            <small>{istClock(a.at)} IST · tap to open</small>
          </button>
        ))}
      </div>

      <nav className="tabbar" aria-label="Sections">
        {(["board", "flow", "chart", "map", "funds"] as View[]).map((v) => (
          <button key={v} className={view === v || (v === "board" && view === "screen") ? "on" : ""} onClick={() => showView(v === "board" && list === "screen" ? "screen" : v)}>
            {v === "board" ? (list === "screen" ? "Screener" : "Boards") : v === "flow" ? "Flow" : v === "chart" ? (active ?? "Chart") : v === "funds" ? "Funds" : "Sectors"}
          </button>
        ))}
      </nav>
    </div>
  );
}
