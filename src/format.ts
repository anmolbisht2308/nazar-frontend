const inr = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inr0 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export const price = (x: number | null | undefined) => (x == null ? "–" : x >= 10000 ? inr0.format(x) : inr.format(x));
export const pct = (x: number, signed = true) => `${signed && x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)}%`;
export const dist = (level: number, ltp: number) => pct(((level - ltp) / ltp) * 100);
export const tone = (x: number) => (x > 0 ? "up" : x < 0 ? "down" : "flat");

export function istClock(ms: number) {
  return new Date(ms + 19800_000).toISOString().slice(11, 19);
}

export function ago(ms: number, now: number) {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}m ago` : `${Math.round(m / 60)}h ago`;
}

export const industryShort = (s: string) =>
  ({
    "Automobile and Auto Components": "Auto",
    "Fast Moving Consumer Goods": "FMCG",
    "Information Technology": "IT",
    "Oil Gas & Consumable Fuels": "Oil & Gas",
    "Construction Materials": "Cement & Materials",
    "Financial Services": "Financials",
  })[s] ?? s;
