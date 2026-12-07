import { useEffect, useRef } from "react";
import {
  CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineSeries, LineStyle, createChart, createSeriesMarkers,
  type IChartApi, type IPrimitivePaneRenderer, type IPriceLine, type ISeriesApi, type ISeriesMarkersPluginApi,
  type ISeriesPrimitive, type SeriesAttachedParameter, type Time, type UTCTimestamp,
} from "lightweight-charts";
import type { Candle, StockData } from "./api.ts";

// Chart times are shown in IST: the library prints UTC, so shift every timestamp by +5:30.
const SHIFT = 19800;
const C = {
  text: "#8b94a3", grid: "rgba(255,255,255,0.045)", line: "#1e232b",
  bull: "#26d07c", bear: "#ff5b5b", liq: "#f2b33d", vwap: "#6aa8ff", muted: "#5b6472",
};

type Target = Parameters<IPrimitivePaneRenderer["draw"]>[0];
type DrawZone = { top: number; bottom: number; t: Time; kind: "bull" | "bear"; tested: boolean; fvg?: boolean };

/** Order-block and fair-value-gap rectangles from their candle to the right edge, behind the candles. */
class ZonesPrimitive implements ISeriesPrimitive<Time> {
  private zones: DrawZone[] = [];
  private p: SeriesAttachedParameter<Time> | null = null;
  attached(p: SeriesAttachedParameter<Time>) { this.p = p; }
  detached() { this.p = null; }
  set(z: DrawZone[]) { this.zones = z; this.p?.requestUpdate(); }
  paneViews() {
    return [{
      zOrder: () => "bottom" as const,
      renderer: () => ({
        draw: (target: Target) => {
          const p = this.p;
          if (!p) return;
          target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
            for (const z of this.zones) {
              const y1 = p.series.priceToCoordinate(z.top);
              const y2 = p.series.priceToCoordinate(z.bottom);
              if (y1 == null || y2 == null) continue;
              const x = Math.max(0, p.chart.timeScale().timeToCoordinate(z.t) ?? 0);
              const y = Math.min(y1, y2);
              const h = Math.max(2, Math.abs(y2 - y1));
              const col = z.kind === "bull" ? "38,208,124" : "255,91,91";
              if (z.fvg) {
                // Fair value gap: a faint band with dashed edges, so it never reads as an order block.
                ctx.fillStyle = `rgba(${col},${z.tested ? 0.05 : 0.08})`;
                ctx.fillRect(x, y, mediaSize.width - x, h);
                ctx.strokeStyle = `rgba(${col},0.55)`;
                ctx.setLineDash([3, 3]);
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(x, Math.round(y) + 0.5);
                ctx.lineTo(mediaSize.width, Math.round(y) + 0.5);
                ctx.moveTo(x, Math.round(y + h) - 0.5);
                ctx.lineTo(mediaSize.width, Math.round(y + h) - 0.5);
                ctx.stroke();
                ctx.setLineDash([]);
                ctx.fillStyle = `rgba(${col},0.8)`;
                ctx.font = "600 10px 'IBM Plex Mono', monospace";
                if (h >= 10) ctx.fillText("FVG", mediaSize.width - 70, y + h / 2 + 3.5);
                continue;
              }
              ctx.fillStyle = `rgba(${col},${z.tested ? 0.1 : 0.16})`;
              ctx.fillRect(x, y, mediaSize.width - x, h);
              ctx.fillStyle = `rgba(${col},0.85)`;
              ctx.fillRect(x, z.kind === "bull" ? y : y + h - 1, mediaSize.width - x, 1);
              ctx.fillRect(x, y, 2, h);
              ctx.font = "600 10px 'IBM Plex Mono', monospace";
              ctx.fillText(z.kind === "bull" ? "BULL OB" : "BEAR OB", x + 6, z.kind === "bull" ? y + h - 4 : y + 11);
            }
          });
        },
      }),
    }];
  }
}

const toTime = (t: number) => (t + SHIFT) as UTCTimestamp;
/** Snap a raw time to the candle that contains it (zones may start inside a coarser candle). */
function snap(t: number, candles: Candle[]): Time {
  let lo = 0, hi = candles.length - 1, ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].t <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return toTime(candles[ans]?.t ?? t);
}

export function Chart({ data }: { data: StockData }) {
  const box = useRef<HTMLDivElement>(null);
  const api = useRef<{
    chart: IChartApi; candles: ISeriesApi<"Candlestick">; volume: ISeriesApi<"Histogram">; vwap: ISeriesApi<"Line">;
    zones: ZonesPrimitive; markers: ISeriesMarkersPluginApi<Time>; lines: IPriceLine[]; key: string;
  } | null>(null);

  useEffect(() => {
    const chart = createChart(box.current!, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: C.text, fontFamily: "'IBM Plex Mono', ui-monospace, monospace", fontSize: 11, attributionLogo: true },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      rightPriceScale: { borderColor: C.line, scaleMargins: { top: 0.08, bottom: 0.2 } },
      timeScale: { borderColor: C.line, timeVisible: true, secondsVisible: false, rightOffset: 6 },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: "#3a4250", labelBackgroundColor: "#1e232b" }, horzLine: { color: "#3a4250", labelBackgroundColor: "#1e232b" } },
      localization: { priceFormatter: (p: number) => p.toFixed(2) },
    });
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: C.bull, downColor: C.bear, wickUpColor: C.bull, wickDownColor: C.bear, borderVisible: false,
      priceLineColor: "#8b94a3", priceLineStyle: LineStyle.Dotted,
    });
    const volume = chart.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
    chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    const vwap = chart.addSeries(LineSeries, { color: C.vwap, lineWidth: 2, lineStyle: LineStyle.Solid, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, title: "VWAP" });
    const zones = new ZonesPrimitive();
    candles.attachPrimitive(zones);
    const markers = createSeriesMarkers(candles, []);
    api.current = { chart, candles, volume, vwap, zones, markers, lines: [], key: "" };
    return () => {
      chart.remove();
      api.current = null;
    };
  }, []);

  useEffect(() => {
    const a = api.current;
    if (!a) return;
    const cs = data.candles;
    a.candles.setData(cs.map((c) => ({ time: toTime(c.t), open: c.o, high: c.h, low: c.l, close: c.c })));
    a.volume.setData(cs.map((c) => ({ time: toTime(c.t), value: c.v, color: c.c >= c.o ? "rgba(38,208,124,0.32)" : "rgba(255,91,91,0.32)" })));
    // Only today's VWAP (it resets every session).
    const lastDay = cs.length ? Math.floor((cs[cs.length - 1].t + SHIFT) / 86400) : 0;
    a.vwap.setData(data.vwap.filter((p) => Math.floor((p.t + SHIFT) / 86400) === lastDay).map((p) => ({ time: toTime(p.t), value: p.v })));

    const an = data.analysis;
    a.zones.set(
      an
        ? [
            ...(an.fvgs ?? []).map((g) => ({ top: g.top, bottom: g.bottom, kind: g.kind, tested: g.touched, t: snap(g.t, cs), fvg: true })),
            ...an.zones.map((z) => ({ top: z.top, bottom: z.bottom, kind: z.kind, tested: z.tested, t: snap(z.t, cs) })),
          ]
        : [],
    );

    a.lines.forEach((l) => a.candles.removePriceLine(l));
    a.lines = [];
    if (an) {
      const add = (price: number | null | undefined, title: string, color: string, style: LineStyle) => {
        if (price == null) return;
        a.lines.push(a.candles.createPriceLine({ price, title, color, lineStyle: style, lineWidth: 1, axisLabelVisible: true }));
      };
      add(an.liquidityAbove?.price, "Liquidity", C.liq, LineStyle.Dashed);
      add(an.liquidityBelow?.price, "Liquidity", C.liq, LineStyle.Dashed);
      // Skip S / R when it sits on the same price as a liquidity line.
      const near = (x: number | null, y: number | null | undefined) => x != null && y != null && Math.abs(x - y) <= an.atr5 * 0.05;
      if (!near(an.resistance, an.liquidityAbove?.price)) add(an.resistance, "R", C.muted, LineStyle.SparseDotted);
      if (!near(an.support, an.liquidityBelow?.price)) add(an.support, "S", C.muted, LineStyle.SparseDotted);
    }
    a.markers.setMarkers(
      an?.sweep
        ? [{
            time: snap(an.sweep.t, cs),
            position: an.sweep.side === "buy" ? "aboveBar" : "belowBar",
            shape: an.sweep.side === "buy" ? "arrowDown" : "arrowUp",
            color: C.liq,
            text: "Sweep",
          }]
        : [],
    );

    const key = `${data.symbol}:${data.tf}`;
    if (a.key !== key) {
      a.key = key;
      // About 4px per candle: ~80 candles on a phone, ~150 on a laptop.
      const fit = Math.round((box.current?.clientWidth ?? 600) / 4);
      const show = Math.min(fit, data.tf === "5m" ? 160 : data.tf === "15m" ? 110 : data.tf === "1h" ? 60 : 100);
      a.chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, cs.length - show), to: cs.length + 4 });
    }
  }, [data]);

  return <div className="chart" ref={box} />;
}
