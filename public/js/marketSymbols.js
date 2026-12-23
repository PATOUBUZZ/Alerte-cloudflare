/* =====================================================================
   marketSymbols.js — Liste des marchés suivis + réglages des widgets
   TradingView (bandeau défilant et onglet « Analyse technique »).

   Pour changer un actif du bandeau ou de l'analyse : modifier MARKETS
   ci-dessous (un seul endroit). Format TradingView : « BOURSE:SYMBOLE ».
   Alternatives si un symbole s'affiche « indisponible » dans le widget :
     • DAX : OANDA:DE30EUR (défaut), XETR:DAX, PEPPERSTONE:GER40
     • S&P 500 : FOREXCOM:SPXUSD (défaut), SP:SPX
   Fichier sans accès au navigateur (pas de DOM) : testé par tests/marche.test.js.
   ===================================================================== */

export const MARKETS = [
  { name: "Or",           pair: "XAU/USD", symbol: "OANDA:XAUUSD" },
  { name: "Bitcoin",      pair: "BTC/USD", symbol: "BITSTAMP:BTCUSD" },
  { name: "Ethereum",     pair: "ETH/USD", symbol: "BITSTAMP:ETHUSD" },
  { name: "Dollar Index", pair: "DXY",     symbol: "TVC:DXY" },
  { name: "S&P 500",      pair: "SPX",     symbol: "FOREXCOM:SPXUSD" },
  { name: "Nasdaq 100",   pair: "NDX",     symbol: "FOREXCOM:NSXUSD" },
  { name: "DAX 40",       pair: "DAX",     symbol: "OANDA:DE30EUR" },
  { name: "EUR/USD",      pair: "EUR/USD", symbol: "FX:EURUSD" },
  { name: "Argent",       pair: "XAG/USD", symbol: "OANDA:XAGUSD" },
  { name: "Pétrole WTI",  pair: "WTI",     symbol: "TVC:USOIL" },
  { name: "US 10 ans",    pair: "US10Y",   symbol: "TVC:US10Y" },
];

/** Unités de temps : id affiché, valeur du widget d'analyse (ta) et du graphique (chart). */
export const TIMEFRAMES = [
  { id: "1m",  ta: "1m",  chart: "1" },
  { id: "5m",  ta: "5m",  chart: "5" },
  { id: "15m", ta: "15m", chart: "15" },
  { id: "1h",  ta: "1h",  chart: "60" },
  { id: "4h",  ta: "4h",  chart: "240" },
  { id: "1D",  ta: "1D",  chart: "D" },
  { id: "1W",  ta: "1W",  chart: "W" },
];

/** Indicateurs préchargés sur le graphique détaillé (RSI, MACD, moyennes mobiles, pivots = supports/résistances). */
export const CHART_STUDIES = [
  "RSI@tv-basicstudies",
  "MACD@tv-basicstudies",
  "MASimple@tv-basicstudies",
  "MAExp@tv-basicstudies",
  "PivotPointsStandard@tv-basicstudies",
];

export const WIDGET_BASE = "https://s3.tradingview.com/external-embedding/embed-widget-";
export const DEFAULT_STATE = { tf: "15m", mode: "grid", asset: "all" };
export const MAX_CUSTOM = 12;

export const tfById = (id) => TIMEFRAMES.find((t) => t.id === id) || TIMEFRAMES.find((t) => t.id === DEFAULT_STATE.tf);

// ---------------------------------------------------------------------
// Symboles saisis par l'administrateur
// ---------------------------------------------------------------------
/** « oanda:eurusd » → « OANDA:EURUSD ». null si le format n'est pas BOURSE:SYMBOLE. */
export function parseCustomSymbol(input) {
  const s = String(input ?? "").trim().toUpperCase().replace(/\s+/g, "");
  return /^[A-Z0-9_]{2,20}:[A-Z0-9_.!&\-/]{1,30}$/.test(s) ? s : null;
}

/** Relit la liste enregistrée dans le navigateur (valeur douteuse → liste propre). */
export function sanitizeCustom(raw) {
  if (!Array.isArray(raw)) return [];
  const known = new Set(MARKETS.map((m) => m.symbol));
  const out = [];
  for (const item of raw) {
    const symbol = parseCustomSymbol(item?.symbol);
    if (!symbol || known.has(symbol) || out.some((o) => o.symbol === symbol)) continue;
    const fallback = symbol.split(":")[1];
    const name = String(item?.name ?? "").trim().slice(0, 24) || fallback;
    out.push({ name, pair: fallback, symbol });
    if (out.length >= MAX_CUSTOM) break;
  }
  return out;
}

export const allMarkets = (custom = []) => [...MARKETS, ...custom];

/** Relit les choix enregistrés (unité de temps, mode, actif) ; toute valeur inconnue revient au défaut. */
export function sanitizeState(raw, markets = MARKETS) {
  const r = raw && typeof raw === "object" ? raw : {};
  const symbols = new Set(markets.map((m) => m.symbol));
  return {
    tf: TIMEFRAMES.some((t) => t.id === r.tf) ? r.tf : DEFAULT_STATE.tf,
    mode: r.mode === "detail" ? "detail" : "grid",
    asset: r.asset === "all" || symbols.has(r.asset) ? r.asset : "all",
  };
}

// ---------------------------------------------------------------------
// Réglages des widgets TradingView (thèmes de l'application : tous deux sombres)
// ---------------------------------------------------------------------
export function tickerConfig(markets = MARKETS) {
  return {
    symbols: markets.map((m) => ({ proName: m.symbol, title: m.name })),
    showSymbolLogo: false,
    isTransparent: true,
    displayMode: "adaptive",
    colorTheme: "dark",
    locale: "fr",
  };
}

export function taConfig(symbol, tfId, height = 330) {
  return {
    interval: tfById(tfId).ta,
    width: "100%",
    height: String(height),
    isTransparent: false,       // fond uni : la graduation de la jauge reste lisible
    symbol,
    showIntervalTabs: false,
    displayMode: "single",
    locale: "fr",
    colorTheme: "dark",
  };
}

export function chartConfig(symbol, tfId, { background = "", timezone = "Etc/UTC" } = {}) {
  return {
    autosize: true,
    symbol,
    interval: tfById(tfId).chart,
    timezone,
    theme: "dark",
    style: "1",
    locale: "fr",
    backgroundColor: background || "rgba(0, 0, 0, 0)",
    gridColor: "rgba(255, 255, 255, 0.06)",
    allow_symbol_change: false,
    hide_side_toolbar: true,
    withdateranges: true,
    studies: CHART_STUDIES,
    support_host: "https://www.tradingview.com",
  };
}
