import type { Analysis, Board, BoardRow, Gap, IndexQuote, Level, Sector, Zone } from "./types.ts";

export type { Analysis, Board, BoardRow, Gap, IndexQuote, Level, Sector, Zone };

export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };
export type Timeframe = "5m" | "15m" | "1h" | "1d";
export type StockData = {
  symbol: string;
  name: string;
  industry: string;
  lot: number | null;
  tf: Timeframe;
  candles: Candle[];
  vwap: { t: number; v: number }[];
  analysis: Analysis | null;
  time: number;
};

// The API lives on Cloud Run in production (VITE_API_URL); in dev Vite proxies /api to localhost:3700.
const API = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

export async function getJSON<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(API + path, { signal, headers: { accept: "application/json" } });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}
