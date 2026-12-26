// 從 FinMind 取得個股資料。每位使用者用自己的 token，不共用、不轉發。
import { adjustBars, buildChips, buildTechnical, comparePeers, hasPriceEvent } from "./indicators.js";
import names from "./stock-names.json" with { type: "json" };

// 試作用的同業名單，尚未人工核對；沒有列出的股票不畫比較圖。
const PEERS = {
  "2330": ["2303", "5347", "6770"],
  "2317": ["2382", "3231", "4938"],
  "2454": ["2379", "3034", "5269"],
  "2308": ["2301", "6282", "6412"],
  "2881": ["2882", "2891", "2886"],
  "2603": ["2609", "2615", "2606"],
  "2303": ["5347", "6770", "2330"],
};
// 日曆天數。個股約 110 個交易日，足夠 60 日均線與 KD 暖機；比較圖只需要 61 個交易日。
const STOCK_DAYS = 170, CHART_DAYS = 110;
// Cloudflare 免費版每次最多 50 個對外請求，預留 5 個給 LINE 與 Gemini。
const MAX_REQUESTS = 45;

export const nameOf = (symbol) => names[symbol];
export const isListed = (symbol) => Object.hasOwn(names, symbol);
export const hasPeers = (symbol) => Object.hasOwn(PEERS, symbol);

const normalize = (name) => name.replace(/[\s*]/g, "").replaceAll("臺", "台");
const symbols = new Map(Object.entries(names).map(([symbol, name]) => [normalize(name), symbol]));
export const symbolByName = (name) => symbols.get(normalize(name)) ?? null;

/** 一次查詢共用的資料來源：同一檔的日線只抓一次，並記錄請求數與失敗原因。 */
export function openMarket(token, today = new Date()) {
  const log = { finmind_requests: 0 };
  const barsCache = new Map();
  const daysAgo = (days) => new Date(today - days * 86_400_000).toISOString().slice(0, 10);

  async function get(dataset, symbol, days) {
    if (log.finmind_requests >= MAX_REQUESTS) throw new Error("請求數已達上限");
    log.finmind_requests += 1;
    const query = new URLSearchParams({ dataset, ...(symbol && { data_id: symbol }), start_date: daysAgo(days) });
    const response = await fetch(`https://api.finmindtrade.com/api/v4/data?${query}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`FinMind HTTP ${response.status}`);
    const { data } = await response.json();
    if (!Array.isArray(data)) throw new Error("FinMind 格式不符");
    return data;
  }

  // 失敗時回傳 null 並留下原因，讓其他資料照常顯示。
  const attempt = (promise) => promise.catch((error) => {
    log.finmind_error = /^(FinMind|請求數)/.test(error.message) ? error.message : error.name;
    return null;
  });

  /** 原始資料列，舊到新；查詢失敗回傳 null。 */
  const rows = (dataset, symbol, days) => attempt(get(dataset, symbol, days));

  function loadBars(symbol, days) {
    const key = `${symbol} ${days}`;
    if (!barsCache.has(key)) barsCache.set(key, attempt(fetchBars(symbol, days)));
    return barsCache.get(key);
  }

  async function fetchBars(symbol, days) {
    const rows = await get("TaiwanStockPrice", symbol, days);
    const raw = rows.map((r) => ({ date: r.date, close: r.close, high: r.max, low: r.min, volume: r.Trading_Volume, spread: r.spread }));
    const dividends = hasPriceEvent(raw) ? await get("TaiwanStockDividendResult", symbol, days) : [];
    return { close: raw.findLast((b) => b.close > 0), adjusted: adjustBars(raw, dividends), has_dividend: dividends.length > 0 };
  }

  /** 日線查詢失敗或沒有資料時回傳 null；籌碼失敗只讓 chips 是 null。 */
  async function loadStock(symbol) {
    const [bars, flows, margins] = await Promise.all([
      loadBars(symbol, STOCK_DAYS),
      attempt(get("TaiwanStockInstitutionalInvestorsBuySellWide", symbol, 30)),
      attempt(get("TaiwanStockMarginPurchaseShortSale", symbol, 30)),
    ]);
    if (!bars?.close) return null;
    const { close, adjusted } = bars;
    return {
      symbol,
      name: names[symbol],
      as_of: close.date,
      close: close.close,
      price_adjusted: bars.has_dividend,
      technical: adjusted && buildTechnical(adjusted),
      chips: adjusted && flows && margins && buildChips(
        adjusted,
        flows.map((r) => ({
          date: r.date,
          foreign: r.Foreign_Investor_buy - r.Foreign_Investor_sell,
          trust: r.Investment_Trust_buy - r.Investment_Trust_sell,
        })),
        margins.map((r) => ({ date: r.date, balance: r.MarginPurchaseTodayBalance })),
      ),
    };
  }

  /** 同業比較；可比同業不足三家時回傳 null。 */
  async function loadPeers(symbol) {
    if (!hasPeers(symbol)) return null;
    const [target, ...peers] = await Promise.all([symbol, ...PEERS[symbol]].map((s) => loadBars(s, CHART_DAYS)));
    if (!target?.adjusted) return null;
    return comparePeers(target.adjusted, Object.fromEntries(PEERS[symbol].map((s, i) => [names[s] ?? s, peers[i]?.adjusted])));
  }

  return { loadStock, loadPeers, rows, log };
}
