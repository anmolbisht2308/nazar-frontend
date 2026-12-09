# Nazar

The web app for Nazar. It shows live order blocks, liquidity and strength boards for every NSE F&O stock. The API is [nazar-server](https://github.com/anmolbisht2308/nazar-server).

It is built with Vite, React 19 and TradingView Lightweight Charts. There's no backend in this repo.

```bash
npm install
npm run dev            # http://localhost:5173 — proxies /api to nazar-server on :3700
npm run build          # dist/
```

In production, set `VITE_API_URL` to the API's address at build time, for example the Cloud Run URL. The API must list this site's origin in its `WEB_ORIGIN`.

## Screens

- **Boards:**
  - Bullish, Bearish, Strongest and Choppy lists
  - each stock has a strength meter, today's sparkline and tags (volume, structure break, sweep, at order block)
  - search, plus a filter by sector
- **Chart:**
  - 5m / 15m / 1h / 1D candles
  - order block zones drawn as a custom series primitive
  - liquidity lines, support and resistance, today's VWAP and sweep markers
- **X-ray:** a price ladder of every level around the live price, plus a plain-English reading.
- **Sector flow:** average change per sector, with advancers and decliners.
- **Funds** (`#funds/<codeA>-<codeB>`): compare two mutual funds.
  - growth of ₹10,000 over 1Y / 3Y / 5Y / Max, with hover
  - head-to-head returns, volatility, worst fall, cost and size
  - holdings overlap (Venn), stocks in both, sector mix, and stocks only in one fund
  - SBI and PPFAS holdings load automatically. For any other AMC, drop its monthly portfolio .xlsx in; `src/xlsx.ts` reads it in the browser and nothing is uploaded.

On phones the three sections become tabs. The app can be installed to the home screen (web manifest).

Charts by [TradingView Lightweight Charts](https://www.tradingview.com/lightweight-charts/). This is a research aid for personal use, not investment advice.
