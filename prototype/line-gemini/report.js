import { costLine, dates, FOOTER, readings } from "./checkup.js";
import { num, signed } from "./format.js";
import { askGemini, describeError } from "./gemini.js";

const INSTRUCTION = `你把台股個股數據改寫成新手看得懂的白話，使用繁體中文與台灣用語。
只根據輸入的 JSON。reading 是已經算好的判讀，不要改變它的結論。
- technical：兩到三句，說明股價與均線的位置、KD 的變化。
- chips：兩到三句，說明法人與融資的變化；strength 是買賣超占成交量的百分比。chips 是 null 時填空字串。
K、D 值的升降照 k_direction、d_direction 寫，不要自己判斷。
數字必須照抄輸入，不自行計算、不換算單位、不補資料。負數可以寫成「減少」或「賣超」加上數值。
只描述數據本身，不推測原因、主力或散戶意圖、籌碼流向誰手上，也不評論看好或看壞。
不預測股價，不給買賣、停損或持股比例的建議，不使用老師口吻，不用 Markdown 或條列編號。`;

const text = { type: "string" };
const SCHEMA = {
  type: "object",
  properties: { technical: text, chips: text },
  required: ["technical", "chips"],
};

export const FORBIDDEN = /建議|停損|停利|加碼|減碼|目標價|進場|出場|Tetsu/i;

/** 向 Gemini 要白話解讀；失敗或沒通過檢查時，text 只含程式整理的數據。 */
export async function writeReport(stock, apiKey, holding) {
  const text = (report) => format(stock, report, holding && costLine(holding, stock.close));
  // 沒有技術面就沒有東西可以解讀，不必呼叫 AI。
  if (!stock.technical) return { text: text(null), ai: "技術面資料不足" };
  const started = Date.now();
  let report = null, ai = "ok", result = {};
  try {
    const { json, ...rest } = await askGemini({
      instruction: INSTRUCTION,
      input: JSON.stringify(withDirections(stock)),
      schema: SCHEMA,
      timeoutMs: 8_000,
    }, apiKey);
    result = rest;
    const problem = findProblem(json, stock);
    if (problem) ai = problem;
    else report = json;
  } catch (error) {
    ai = describeError(error);
  }
  return { text: text(report), ai, gemini_ms: Date.now() - started, ...result };
}

// 比對時忽略正負號，因為「-860」會寫成「減少 860」。
export const numbersIn = (value) => (value.match(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g) ?? []).map((n) => Number(n.replaceAll(",", "")));

const direction = (from, to) => (to > from ? "上升" : to < from ? "下降" : "持平");

function withDirections(stock) {
  const t = stock.technical;
  const technical = { ...t, k_direction: direction(t.k_previous, t.k), d_direction: direction(t.d_previous, t.d) };
  return { ...stock, technical };
}

// 抓「從 76.4 升至 75.8」這種數字都對、方向寫反的句子。
export function hasWrongDirection(written) {
  const changes = written.matchAll(/[從由][^\d，。]{0,6}([\d,.]*\d)[^\d，。]{0,4}?([升漲增降跌滑減])[^\d，。]{0,3}([\d,.]*\d)/g);
  return [...changes].some(([, from, verb, to]) => {
    const [before, after] = [from, to].map((n) => Number(n.replaceAll(",", "")));
    return "升漲增".includes(verb) ? after < before : after > before;
  });
}

// ponytail: 只核對數字是否存在與升降方向，抓不到其他「數字對、意思錯」；正式版要逐欄核對。
function findProblem(report, stock) {
  const parts = [report.technical, report.chips];
  if (parts.some((part) => typeof part !== "string") || !report.technical) return "格式不符";
  if (stock.chips && !report.chips) return "缺少籌碼解讀";
  const written = parts.join("\n");
  if (written.length > 1000) return "太長";
  if (hasWrongDirection(written)) return "升降方向寫反";
  if (FORBIDDEN.test(written)) return "含禁用詞";
  const allowed = new Set([...numbersIn(JSON.stringify(stock)), ...numbersIn("5 20 60 9 3")]);
  const unknown = numbersIn(written).filter((n) => !allowed.has(n));
  return unknown.length ? `數字不在資料中：${unknown.join("、")}` : null;
}


function format(stock, report, cost) {
  const t = stock.technical, c = stock.chips;
  return [
    `${stock.symbol} ${stock.name}\n收盤 ${num(stock.close)} 元｜${dates(stock)}`,
    // 摘要最重要，只用算好的判讀組成，不讓 AI 改寫。
    `摘要：${readings(stock)}`,
    ...(cost ? [`你的持股\n${cost}`] : []),
    ...(report || !t ? [] : ["AI 解讀暫時無法提供，以下是原始數據。"]),
    t ? [
      stock.price_adjusted ? "技術面（股價已還原除權息）" : "技術面",
      `20 日均線 ${num(t.ma20)}（${t.ma20_direction}）、60 日均線 ${num(t.ma60)}（${t.ma60_direction}）`,
      `K ${t.k}／D ${t.d}，前一日 K ${t.k_previous}／D ${t.d_previous}`,
      ...(report ? [report.technical] : []),
    ].join("\n") : "技術面\n資料不足：上市未滿 65 個交易日，或近期有減資、分割等無法還原的價格調整。",
    c
      ? [
          "籌碼面",
          `近 5 日外資 ${signed(c.foreign_net_5d_lots)} 張、投信 ${signed(c.trust_net_5d_lots)} 張`,
          `占成交量：外資 ${signed(c.foreign_strength_5d_percent)}%、投信 ${signed(c.trust_strength_5d_percent)}%`,
          marginLine(c),
          ...(report ? [report.chips] : []),
        ].join("\n")
      : "籌碼面\n資料不足",
    FOOTER,
  ].join("\n\n");
}

function marginLine(c) {
  if (c.margin_balance_lots === null) return "融資：沒有資料";
  const percent = c.margin_change_5d_percent === null ? "" : `（${signed(c.margin_change_5d_percent)}%）`;
  return `融資 ${num(c.margin_balance_lots)} 張，近 5 日 ${signed(c.margin_change_5d_lots)} 張${percent}`;
}
