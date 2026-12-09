// One real URL per view, so search engines can index each one:
//   /  ·  /stock/RELIANCE  ·  /flow  ·  /sectors  ·  /funds(/<codeA>-<codeB>)
// The old #hash links (#RELIANCE, #flow, #sectors, #funds/…) still open the right view.

export type View = "board" | "flow" | "map" | "chart" | "sectors" | "funds" | "screen";
export type Route = { view: View; symbol: string | null };

export function readRoute(): Route {
  const h = location.hash;
  if (h === "#flow") return { view: "flow", symbol: null };
  if (h === "#sectors") return { view: "map", symbol: null };
  if (h.startsWith("#funds")) return { view: "funds", symbol: null };
  if (h.length > 1) return { view: "chart", symbol: decodeURIComponent(h.slice(1)).toUpperCase() };

  const p = location.pathname.replace(/\/+$/, "") || "/";
  if (p === "/flow") return { view: "flow", symbol: null };
  if (p === "/sectors") return { view: "map", symbol: null };
  if (p === "/funds" || p.startsWith("/funds/")) return { view: "funds", symbol: null };
  if (p === "/screener" || p.startsWith("/screener/")) return { view: "screen", symbol: null };
  const m = p.match(/^\/stock\/([^/]+)$/);
  if (m) return { view: "chart", symbol: decodeURIComponent(m[1]).toUpperCase() };
  return { view: "board", symbol: null };
}

export function pathFor(view: View, symbol: string | null): string {
  if (view === "flow") return "/flow";
  if (view === "map" || view === "sectors") return "/sectors";
  if (view === "funds") return "/funds";
  if (view === "screen") return "/screener";
  if (view === "chart" && symbol) return `/stock/${encodeURIComponent(symbol)}`;
  return "/";
}

// Keep in step with scripts/prerender.mjs, which writes the same titles into the static HTML.
export function titleFor(view: View, symbol: string | null, name?: string): string {
  if (view === "flow") return "Sector Flow: Where NSE F&O Money Is Moving Today | Nazar";
  if (view === "map" || view === "sectors") return "NSE F&O Sector Heatmap, Live | Nazar";
  if (view === "funds") return "Compare Mutual Funds: Holdings Overlap, Returns & Costs | Nazar";
  if (view === "screen") return "Free NSE F&O Stock Screener: Order Blocks, Volume & Liquidity | Nazar";
  if (symbol) return `${symbol}${name ? ` (${name})` : ""} Order Blocks & Liquidity, Live | Nazar`;
  return "Nazar: Free NSE F&O Scanner for Order Blocks & Liquidity";
}
