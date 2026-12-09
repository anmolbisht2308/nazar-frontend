import { useEffect, useState } from "react";
import { getJSON, type BoardRow, type StockData, type Timeframe } from "./api.ts";
import { Chart } from "./Chart.tsx";
import { industryShort, pct } from "./format.ts";
import { Price } from "./motion.tsx";
import { Meter } from "./Spark.tsx";
import { XRay } from "./XRay.tsx";
import { Star } from "./Board.tsx";
import { useWatch } from "./watch.ts";

const TFS: Timeframe[] = ["5m", "15m", "1h", "1d"];

export function Stock({ symbol, row, live }: { symbol: string; row: BoardRow | undefined; live: boolean }) {
  const [tf, setTf] = useState<Timeframe>("5m");
  const [data, setData] = useState<StockData | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const d = await getJSON<StockData>(`/api/stock/${encodeURIComponent(symbol)}?tf=${tf}`, ctrl.signal);
        setData(d);
        setErr(null);
      } catch (e) {
        if ((e as Error).name !== "AbortError") setErr((e as Error).message);
      }
      if (live) timer = setTimeout(load, 30_000);
    };
    load();
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [symbol, tf, live]);

  // Keep the previous chart on screen (dimmed) while the next one loads.
  const loading = !data || data.symbol !== symbol || data.tf !== tf;
  const shown = data && data.symbol === symbol ? data : null;
  const a = shown?.analysis ?? null;
  const ltp = a?.ltp ?? row?.ltp;
  const chg = a?.chgPct ?? row?.chgPct ?? 0;
  const bias = a?.bias ?? row?.bias ?? "choppy";
  const starred = useWatch().includes(symbol);

  return (
    <section className="panel stock" aria-label={`${symbol} chart`}>
      <header className="stock-head">
        <div className="stock-id">
          <div className="stock-title">
            <h1>{symbol}</h1>
            <Star symbol={symbol} on={starred} row={row} className="big" />
          </div>
          <p className="muted">{shown?.name ?? row?.name} · {industryShort(shown?.industry ?? row?.industry ?? "")}{shown?.lot ? ` · lot ${shown.lot}` : ""}</p>
        </div>
        <div className="stock-px">
          <Price value={ltp} className="big-num" />
          <span className={chg > 0 ? "up" : chg < 0 ? "down" : ""}>{pct(chg)}</span>
        </div>
        <div className="stock-bias">
          <span className={`bias-pill ${bias}`}>{bias}</span>
          <Meter value={a?.strength ?? row?.strength ?? 0} bias={bias} />
        </div>
      </header>
      <div className="chart-tools">
        <div className="seg" role="group" aria-label="Timeframe">
          {TFS.map((t) => (
            <button key={t} className={t === tf ? "on" : ""} onClick={() => setTf(t)}>{t}</button>
          ))}
        </div>
        <ul className="legend" aria-label="Chart legend">
          <li><i className="lg-ob-bull" />Bull OB</li>
          <li><i className="lg-ob-bear" />Bear OB</li>
          <li><i className="lg-fvg" />FVG</li>
          <li><i className="lg-liq" />Liquidity</li>
          <li><i className="lg-vwap" />VWAP</li>
        </ul>
      </div>
      <div className={`chart-wrap ${loading ? "loading" : ""}`}>
        {data ? <Chart data={data} /> : <div className="chart" />}
        {err && <p className="error-inline">{err}</p>}
      </div>
      {a && <XRay key={symbol} a={a} />}
    </section>
  );
}
