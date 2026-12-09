// After `vite build`: write one static HTML page per view and per F&O stock, plus sitemap.xml.
// Each page gets its own title, description, canonical URL, share card and structured data, and
// a plain-HTML summary inside #root (search engines and link previews read it; React replaces it
// as soon as the app starts). Titles must stay in step with src/route.ts.
import { mkdir, readFile, writeFile } from "node:fs/promises";

const SITE = "https://nazar.anmolbisht.com";
const API = (process.env.VITE_API_URL || "https://nazar-api-gybt5pzxva-el.a.run.app").replace(/\/$/, "");
const DIST = new URL("../dist/", import.meta.url);
const FALLBACK = new URL("../seo/stocks.json", import.meta.url);
const TODAY = new Date().toISOString().slice(0, 10);
const AUTHOR = { "@type": "Person", name: "Anmol Bisht", url: "https://anmolbisht.com" };

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const json = (o) => JSON.stringify(o).replace(/</g, "\\u003c");

// The live F&O list from the API; the committed copy if the API is busy (first scan) or unreachable.
async function stockList() {
  try {
    const res = await fetch(`${API}/api/board`, { signal: AbortSignal.timeout(20_000) });
    const rows = (await res.json()).rows ?? [];
    if (rows.length >= 100) return rows.map(({ symbol, name, industry }) => ({ symbol, name, industry }));
    console.warn(`prerender: API returned ${rows.length} rows, using seo/stocks.json`);
  } catch (e) {
    console.warn(`prerender: API unreachable (${e.message}), using seo/stocks.json`);
  }
  return JSON.parse(await readFile(FALLBACK, "utf8"));
}

const stocks = (await stockList()).sort((a, b) => a.symbol.localeCompare(b.symbol));
const N = stocks.length;
const byIndustry = new Map();
for (const s of stocks) byIndustry.set(s.industry, [...(byIndustry.get(s.industry) ?? []), s]);
const industries = [...byIndustry.keys()].sort();

const stockPath = (sym) => `/stock/${encodeURIComponent(sym)}`;
const stockLink = (s) => `<a href="${stockPath(s.symbol)}">${esc(s.symbol)}</a>`;

const nav = `<nav class="pre-nav" aria-label="Nazar"><a href="/">Scanner</a><a href="/screener">Screener</a><a href="/flow">Flow</a><a href="/sectors">Sectors</a><a href="/funds">Funds</a></nav>`;
const PRESETS = JSON.parse(await readFile(new URL("../src/screener-presets.json", import.meta.url), "utf8"));
for (const p of PRESETS) if (!/^[a-z0-9-]+$/.test(p.slug)) throw new Error(`prerender: bad preset slug "${p.slug}"`);
const presetLinks = PRESETS.map((p) => `<a href="/screener/${p.slug}">${esc(p.name)}</a>`).join(" ");
const foot = `<p class="pre-small">Prices from Yahoo Finance; levels come from fixed rules on 5-minute candles. A research aid, not investment advice. Built by <a href="https://anmolbisht.com">Anmol Bisht</a>.</p>`;

const app = {
  "@type": "WebApplication",
  "@id": `${SITE}/#app`,
  name: "Nazar",
  url: `${SITE}/`,
  applicationCategory: "FinanceApplication",
  operatingSystem: "Any (web browser)",
  isAccessibleForFree: true,
  offers: { "@type": "Offer", price: "0", priceCurrency: "INR" },
  inLanguage: "en-IN",
  author: AUTHOR,
  featureList: [
    "Order blocks on 5-minute candles",
    "Liquidity pools above and below price",
    "Support and resistance",
    "Relative volume and strength ranking",
    "Sector flow and heatmap",
    "Mutual fund comparison with holdings overlap",
  ],
};
const website = { "@type": "WebSite", "@id": `${SITE}/#site`, name: "Nazar", url: `${SITE}/`, inLanguage: "en-IN", publisher: AUTHOR };
const crumbs = (items) => ({
  "@type": "BreadcrumbList",
  itemListElement: items.map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: `${SITE}${path}` })),
});

const pages = [
  {
    path: "/",
    title: "Nazar: Free NSE F&O Scanner for Order Blocks & Liquidity",
    description: `Free live scanner for all ${N} NSE F&O stocks: order blocks, liquidity pools, support and resistance, relative volume and strength ranking, refreshed every 30 seconds in market hours.`,
    graph: [website, app],
    body: `<h1>Nazar: a free live scanner for NSE F&amp;O stocks</h1>
<p>Nazar scans all ${N} stocks in India's futures and options segment every 30 seconds during market hours. For each one it marks bullish and bearish order blocks, the liquidity resting above and below price, nearby support and resistance, relative volume and a strength score, then ranks them so the strongest and weakest setups are on top.</p>
<p>Filter them yourself in the <a href="/screener">free F&amp;O screener</a>: ${presetLinks}.</p>
<p>Also here: <a href="/flow">sector flow</a>, a <a href="/sectors">sector heatmap</a> and a <a href="/funds">mutual fund compare tool</a> that shows the overlap between two funds' holdings.</p>
<h2>All ${N} F&amp;O stocks by sector</h2>
${industries.map((ind) => `<h3>${esc(ind)}</h3><p class="pre-list">${byIndustry.get(ind).map(stockLink).join(" ")}</p>`).join("\n")}`,
  },
  {
    path: "/flow",
    title: "Sector Flow: Where NSE F&O Money Is Moving Today | Nazar",
    description: `See which sectors money is moving into and out of today across ${N} NSE F&O stocks: advancers vs decliners, strength and relative volume by sector, updated live.`,
    graph: [website, { "@type": "WebPage", name: "Sector flow", url: `${SITE}/flow`, isPartOf: { "@id": `${SITE}/#site` } }, crumbs([["Nazar", "/"], ["Sector flow", "/flow"]])],
    body: `<h1>Sector flow for NSE F&amp;O stocks</h1><p>Where money is moving today: every F&amp;O sector with its advancers and decliners, average strength and relative volume, updated live in market hours.</p><p>Sectors covered: ${industries.map(esc).join(", ")}.</p>`,
  },
  {
    path: "/sectors",
    title: "NSE F&O Sector Heatmap, Live | Nazar",
    description: `A live heatmap of all ${N} NSE F&O stocks grouped by sector, sized and coloured by today's move, with order block and liquidity details a tap away.`,
    graph: [website, { "@type": "WebPage", name: "Sector heatmap", url: `${SITE}/sectors`, isPartOf: { "@id": `${SITE}/#site` } }, crumbs([["Nazar", "/"], ["Sector heatmap", "/sectors"]])],
    body: `<h1>NSE F&amp;O sector heatmap</h1><p>All ${N} F&amp;O stocks grouped by sector and coloured by today's move. Tap a stock for its order blocks and liquidity.</p><p>${industries.map(esc).join(" · ")}</p>`,
  },
  {
    path: "/screener",
    title: "Free NSE F&O Stock Screener: Order Blocks, Volume & Liquidity | Nazar",
    description: `Screen all ${N} NSE F&O stocks live by bias, strength, relative volume, today's move, order blocks, liquidity sweeps, support, resistance and sector. Free, no sign-up, shareable links.`,
    graph: [
      website,
      { "@type": "WebApplication", name: "Nazar F&O screener", url: `${SITE}/screener`, applicationCategory: "FinanceApplication", operatingSystem: "Any (web browser)", isAccessibleForFree: true, offers: { "@type": "Offer", price: "0", priceCurrency: "INR" }, author: AUTHOR },
      crumbs([["Nazar", "/"], ["Screener", "/screener"]]),
    ],
    body: `<h1>Free NSE F&amp;O stock screener</h1>
<p>Filter all ${N} F&amp;O stocks on Nazar's live 5-minute scan: bias, strength, relative volume, today's move, order blocks, fair value gaps, liquidity sweeps, breaks of structure, distance to support or resistance, and sector. Every screen is a link you can share. Matches are filters, not recommendations.</p>
<h2>Ready-made screens</h2>
<ul>${PRESETS.map((p) => `<li><a href="/screener/${p.slug}">${esc(p.title)}</a>: ${esc(p.explain)}</li>`).join("")}</ul>`,
  },
  ...PRESETS.map((p) => ({
    path: `/screener/${p.slug}`,
    title: `${p.title} | Nazar`,
    description: p.description,
    graph: [website, { "@type": "WebPage", name: p.title, url: `${SITE}/screener/${p.slug}`, isPartOf: { "@id": `${SITE}/#site` } }, crumbs([["Nazar", "/"], ["Screener", "/screener"], [p.name, `/screener/${p.slug}`]])],
    body: `<p class="pre-small"><a href="/">Nazar</a> › <a href="/screener">Screener</a> › ${esc(p.name)}</p>
<h1>${esc(p.title)}</h1>
<p>${esc(p.explain)} The list updates live from Nazar's scan of all ${N} NSE F&amp;O stocks, every 30 seconds in market hours. It is a filter on fixed rules, not a recommendation.</p>
<h2>Other screens</h2><p class="pre-list">${PRESETS.filter((x) => x.slug !== p.slug).map((x) => `<a href="/screener/${x.slug}">${esc(x.name)}</a>`).join(" ")}</p>`,
  })),
  {
    path: "/funds",
    title: "Compare Mutual Funds: Holdings Overlap, Returns & Costs | Nazar",
    description: "Compare two Indian mutual funds side by side: common stocks and portfolio overlap, sector mix, returns over 1, 3 and 5 years, expense ratio, fund size and risk. Free, no sign-up.",
    graph: [
      website,
      {
        "@type": "WebApplication",
        name: "Nazar mutual fund compare",
        url: `${SITE}/funds`,
        applicationCategory: "FinanceApplication",
        operatingSystem: "Any (web browser)",
        isAccessibleForFree: true,
        offers: { "@type": "Offer", price: "0", priceCurrency: "INR" },
        author: AUTHOR,
      },
      crumbs([["Nazar", "/"], ["Compare mutual funds", "/funds"]]),
    ],
    body: `<h1>Compare two mutual funds</h1><p>Pick any two Indian mutual funds to see the stocks they both hold and how much their portfolios overlap, their sector mix, how ₹10,000 grew in each over 1, 3 and 5 years, and their expense ratio, fund size, volatility, worst fall and risk label.</p><p>NAV history from AMFI; holdings update every month as funds publish them. Free, with no sign-up.</p>`,
  },
  ...stocks.map((s) => {
    const peers = byIndustry.get(s.industry).filter((p) => p.symbol !== s.symbol);
    const path = stockPath(s.symbol);
    return {
      path,
      title: `${s.symbol} (${s.name}) Order Blocks & Liquidity, Live | Nazar`,
      description: `${s.name} (NSE: ${s.symbol}) live order blocks, liquidity zones, support and resistance on 5-minute candles, with VWAP, relative volume and a strength score. Free F&O chart.`,
      graph: [
        website,
        {
          "@type": "WebPage",
          name: `${s.symbol} order blocks and liquidity`,
          url: `${SITE}${path}`,
          isPartOf: { "@id": `${SITE}/#site` },
          about: { "@type": "Corporation", name: s.name, tickerSymbol: `NSE:${s.symbol}` },
        },
        crumbs([["Nazar", "/"], [s.industry, "/sectors"], [s.symbol, path]]),
      ],
      body: `<p class="pre-small"><a href="/">Nazar</a> › <a href="/sectors">${esc(s.industry)}</a> › ${esc(s.symbol)}</p>
<h1>${esc(s.name)} (${esc(s.symbol)}): order blocks and liquidity</h1>
<p>A live 5-minute chart of ${esc(s.name)} (NSE: ${esc(s.symbol)}) with its bullish and bearish order blocks, the liquidity resting above and below price, nearby support and resistance, VWAP, relative volume and Nazar's strength score, refreshed every 30 seconds in market hours. Switch to 15-minute, hourly or daily candles for the bigger picture.</p>
${peers.length ? `<h2>Other ${esc(s.industry)} stocks</h2><p class="pre-list">${peers.map(stockLink).join(" ")}</p>` : ""}`,
    };
  }),
];

const template = await readFile(new URL("index.html", DIST), "utf8");
if (!template.includes("<!--seo-->") || !template.includes('<div id="root"></div>')) throw new Error("prerender: markers missing from dist/index.html");

function render(p) {
  const url = `${SITE}${p.path}`;
  const head = `<title>${esc(p.title)}</title>
    <meta name="description" content="${esc(p.description)}" />
    <link rel="canonical" href="${url}" />
    <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Nazar" />
    <meta property="og:locale" content="en_IN" />
    <meta property="og:url" content="${url}" />
    <meta property="og:title" content="${esc(p.title)}" />
    <meta property="og:description" content="${esc(p.description)}" />
    <meta property="og:image" content="${SITE}/og.png" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="Nazar: live order blocks and liquidity for NSE F&amp;O stocks" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${esc(p.title)}" />
    <meta name="twitter:description" content="${esc(p.description)}" />
    <meta name="twitter:image" content="${SITE}/og.png" />
    <script type="application/ld+json">${json({ "@context": "https://schema.org", "@graph": p.graph })}</script>`;
  return template
    .replace(/<!--seo-->[\s\S]*?<!--\/seo-->/, head)
    .replace('<div id="root"></div>', `<div id="root"><div class="pre">${nav}\n${p.body}\n${foot}</div></div>`);
}

for (const p of pages) {
  const file = p.path === "/" ? new URL("index.html", DIST) : new URL(`.${p.path}/index.html`, DIST);
  await mkdir(new URL(".", file), { recursive: true });
  await writeFile(file, render(p));
}

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map((p) => `  <url><loc>${SITE}${p.path}</loc><lastmod>${TODAY}</lastmod><changefreq>daily</changefreq><priority>${p.path === "/" ? "1.0" : p.path.startsWith("/stock/") ? "0.7" : p.path.startsWith("/screener/") ? "0.8" : "0.9"}</priority></url>`).join("\n")}
</urlset>
`;
await writeFile(new URL("sitemap.xml", DIST), sitemap);
console.log(`prerender: ${pages.length} pages + sitemap.xml (${N} stocks)`);
