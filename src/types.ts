// Shapes returned by the Nazar API (nazar-server: src/engine.ts and src/scanner.ts). Keep in sync.

export type Bias = "bullish" | "bearish" | "choppy";

export type Zone = { kind: "bull" | "bear"; top: number; bottom: number; t: number; strength: number; tested: boolean };

export type Gap = { kind: "bull" | "bear"; top: number; bottom: number; t: number; size: number; touched: boolean };

export type Level = { price: number; kind: "eqh" | "eql" | "pdh" | "pdl" | "swing-high" | "swing-low" | "day-high" | "day-low"; label: string; t?: number };

export type Sweep = { side: "buy" | "sell"; price: number; t: number; label: string };

export type Analysis = {
  ltp: number; prevClose: number; chgPct: number; open: number; dayHigh: number; dayLow: number;
  vwap: number; atr5: number; atrDailyPct: number; normMove: number; rvol: number; efficiency: number; rangePos: number;
  trend: "up" | "down" | "flat"; bos: "up" | "down" | null;
  zones: Zone[]; ob: Zone | null; fvgs: Gap[];
  liquidityAbove: Level | null; liquidityBelow: Level | null; pools: Level[];
  support: number | null; resistance: number | null; sweep: Sweep | null;
  score: number; strength: number; bias: Bias; tags: string[]; sessionDay: number;
};

export type MarketStatus = { state: "open" | "pre-open" | "closed"; label: string; istTime: string };

export type BoardRow = {
  symbol: string; name: string; industry: string;
  ltp: number; chgPct: number; score: number; strength: number; bias: Bias;
  rvol: number; tags: string[]; spark: number[];
  ob: { top: number; bottom: number; kind: "bull" | "bear" } | null;
  support: number | null; resistance: number | null;
  liquidityAbove: number | null; liquidityBelow: number | null;
};

export type Sector = { industry: string; count: number; medChg: number; avgChg: number; avgScore: number; adv: number; dec: number; leader: string; laggard: string };

export type IndexQuote = { id: string; name: string; price: number; chgPct: number; spark: number[] };

export type Board = {
  updatedAt: number; dataTime: number; market: MarketStatus; indices: IndexQuote[];
  breadth: { bullish: number; bearish: number; choppy: number; adv: number; dec: number };
  sectors: Sector[]; rows: BoardRow[]; failed: string[];
};
