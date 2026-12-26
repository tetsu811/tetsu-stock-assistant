import { num, signed } from "./format.js";
import { hasPeers, isListed, nameOf } from "./market.js";

export const MAX_STOCKS = 5;
const PERIODS = [5, 20, 60];
const RED = "#D64545", GREEN = "#2E9E62", GREY = "#777777";

const round2 = (n) => Math.round(n * 100) / 100;

// 確認中的持股放在 LINE 按鈕的 data 裡，伺服器端不必暫存。LINE 上限 300 字，所以用陣列。
const encode = (action, holdings) =>
  JSON.stringify({ a: action, h: holdings.map((h) => [h.symbol, h.cost, h.pnl, h.pnl_percent]) });

const postback = (label, displayText, action, holdings) => ({
  type: "postback", label, displayText, data: encode(action, holdings),
});

const withoutCost = ({ symbol }) => ({ symbol, cost: null, pnl: null, pnl_percent: null });

export function parseAction(data) {
  try {
    const { a: action, h: rows } = JSON.parse(data);
    const valid = ["checkup", "chart", "full"].includes(action) && rows.length > 0 && rows.length <= MAX_STOCKS && rows.every(
      ([symbol, ...values]) => isListed(symbol) && values.length === 3 && values.every((v) => v === null || Number.isFinite(v)));
    if (!valid) return null;
    return { action, holdings: rows.map(([symbol, cost, pnl, pnl_percent]) => ({ symbol, cost, pnl, pnl_percent })) };
  } catch {
    return null;
  }
}

export function confirmButtons(holdings) {
  const stocksOnly = holdings.map(withoutCost);
  return {
    items: [
      postback("只分析股票", "只分析股票", "checkup", stocksOnly),
      postback("加入成本與損益", "加入成本與損益", "checkup", holdings),
    ].map((action) => ({ type: "action", action })),
  };
}

/** 個人成本與損益的說明；截圖沒有的不反推。這段由程式寫，不交給 AI。 */
export function costLine({ cost, pnl, pnl_percent }, close) {
  const parts = [];
  if (cost > 0) {
    const gap = round2((close / cost - 1) * 100);
    parts.push(`成本 ${num(cost)}，收盤${gap === 0 ? "與成本相同" : `${gap > 0 ? "高於" : "低於"}成本 ${num(Math.abs(gap))}%`}`);
  }
  if (pnl !== null) parts.push(`截圖損益 ${signed(pnl)}${pnl_percent === null ? "" : `（${signed(pnl_percent)}%）`}`);
  else if (pnl_percent !== null) parts.push(`截圖損益率 ${signed(pnl_percent)}%`);
  return parts.join("｜") || null;
}

/** 每檔一行摘要。比較圖另外點了才抓，避免單次超過免費版的 CPU 上限。 */
export async function runCheckup(holdings, market) {
  const loaded = await Promise.all(holdings.map((h) => market.loadStock(h.symbol)));
  return [summaryMessage(holdings, Object.fromEntries(holdings.map((h, i) => [h.symbol, loaded[i]])))];
}

export async function runChart(symbol, market) {
  const comparison = await market.loadPeers(symbol);
  return [comparison ? chartMessage(symbol, comparison) : { type: "text", text: "目前可比同業資料不足，沒有比較圖。" }];
}

const label = (text, options = {}) => ({ type: "text", text, size: "sm", wrap: true, ...options });
const button = (action) => ({ type: "button", height: "sm", style: "link", action });
const column = (contents, options = {}) => ({ type: "box", layout: "vertical", contents, ...options });
const bubble = (contents) => ({ type: "bubble", size: "mega", body: column(contents, { spacing: "md" }) });

export function summaryMessage(holdings, stocks) {
  return { type: "flex", altText: `持股健診：${holdings.length} 檔`, contents: bubble([
    label("持股健診", { size: "lg", weight: "bold" }),
    ...holdings.flatMap((h) => [{ type: "separator" }, stockRow(h, stocks[h.symbol])]),
    label(FOOTER, { size: "xxs", color: GREY }),
  ]) };
}

function stockRow(holding, stock) {
  const title = `${nameOf(holding.symbol)} ${holding.symbol}`;
  if (!stock) return column([label(title, { weight: "bold" }), label("目前查不到這檔的資料，請稍後再試。")], { spacing: "xs" });
  const cost = costLine(holding, stock.close);
  return column([
    label(`${title}｜${num(stock.close)} 元`, { weight: "bold" }),
    label(readings(stock)),
    ...(cost ? [label(cost, { size: "xs", color: GREY })] : []),
    label(dates(stock), { size: "xxs", color: GREY }),
    { type: "box", layout: "horizontal", contents: [
      button(postback("看完整", `看 ${stock.name} 完整報告`, "full", [holding])),
      hasPeers(stock.symbol)
        ? button(postback("同業比較", `看 ${stock.name} 同業比較`, "chart", [withoutCost(holding)]))
        : label("還沒有同業名單", { size: "xs", color: GREY, align: "center", gravity: "center" }),
    ] },
  ], { spacing: "xs" });
}

export const FOOTER = "資料來源：FinMind（證交所、櫃買中心）。僅供試作，不構成買賣建議。";

/** 股價與籌碼的公布時間不同，日期不一樣時分開標示。 */
export const dates = ({ as_of, chips }) => `資料日 ${as_of}${chips && chips.as_of !== as_of ? `，籌碼到 ${chips.as_of}` : ""}`;

/** 用算好的判讀組成一句話，不交給 AI。 */
export const readings = ({ technical, chips }) =>
  `${technical?.reading ?? "技術面資料不足"}。${chips?.reading ?? "籌碼面資料不足"}。`;

export function chartMessage(symbol, { as_of, returns, peers, median }) {
  const name = nameOf(symbol);
  const rows = [{ name, returns, color: "" }, ...peers.map((p) => ({ ...p, color: "66" })), { name: "同業中位數", returns: median, color: "AA" }];
  const longest = Math.max(...rows.flatMap((r) => PERIODS.map((p) => Math.abs(r.returns[p])))) || 1;
  const bar = (row, value) => ({
    type: "box", layout: "horizontal", alignItems: "center", spacing: "sm", contents: [
      label(row.name, { size: "xs", flex: 3, weight: row.name === name ? "bold" : "regular" }),
      column([
        column([{ type: "filler" }], {
          width: `${Math.max(1, round2((Math.abs(value) / longest) * 100))}%`,
          height: "10px", cornerRadius: "2px",
          // 台股習慣紅漲綠跌；自己用實色，同業用淡色。
          backgroundColor: (value >= 0 ? RED : GREEN) + row.color,
        }),
      ], { flex: 5 }),
      label(`${signed(value)}%`, { size: "xs", flex: 3, align: "end" }),
    ],
  });
  return { type: "flex", altText: `${name} 同業比較`, contents: bubble([
    label(`${name} ${symbol} 同業比較`, { size: "lg", weight: "bold" }),
    label("紅漲綠跌｜已還原除權息", { size: "xs", color: GREY }),
    ...PERIODS.map((period) => column([
      label(`近 ${period} 日漲跌幅`, { size: "sm", weight: "bold" }),
      ...rows.map((row) => bar(row, row.returns[period])),
      label(comparison(returns[period], median[period]), { size: "xs", color: GREY }),
    ], { spacing: "xs" })),
    label(`資料日 ${as_of}。\n${FOOTER}`, { size: "xxs", color: GREY }),
  ]) };
}

function comparison(value, median) {
  const gap = round2(value - median);
  return gap === 0 ? "與同業中位數相同" : `${gap > 0 ? "領先" : "落後"}同業中位數 ${num(Math.abs(gap))} 個百分點`;
}
