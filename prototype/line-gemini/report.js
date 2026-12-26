import { askGemini, describeError } from "./gemini.js";

const INSTRUCTION = `你把台股個股數據改寫成新手看得懂的白話，使用繁體中文與台灣用語。
只根據輸入的 JSON。reading 是已經算好的判讀，不要改變它的結論。
- technical：兩到三句，說明股價與均線的位置、KD 的變化。
- chips：兩到三句，說明法人與融資的變化。chips 是 null 時填空字串。
數字必須照抄輸入，不自行計算、不換算單位、不補資料。負數可以寫成「減少」或「賣超」加上數值。
只描述數據本身，不推測原因、主力或散戶意圖、籌碼流向誰手上，也不評論看好或看壞。
不預測股價，不給買賣、停損或持股比例的建議，不使用老師口吻，不用 Markdown 或條列編號。`;

const text = { type: "string" };
const SCHEMA = {
  type: "object",
  properties: { technical: text, chips: text },
  required: ["technical", "chips"],
};

const FORBIDDEN = /建議|停損|停利|加碼|減碼|目標價|進場|出場|Tetsu/i;

/** 向 Gemini 要白話解讀；失敗或沒通過檢查時，text 只含程式整理的數據。 */
export async function writeReport(stock, apiKey) {
  const started = Date.now();
  let report = null, ai = "ok", result = {};
  try {
    const { json, ...rest } = await askGemini({
      instruction: INSTRUCTION,
      input: JSON.stringify(stock),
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
  return { text: format(stock, report), ai, gemini_ms: Date.now() - started, ...result };
}

// 比對時忽略正負號，因為「-860」會寫成「減少 860」。
const numbersIn = (value) => (value.match(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g) ?? []).map((n) => Number(n.replaceAll(",", "")));

// ponytail: 只確認數字出現在輸入裡，抓不到「數字對、欄位講錯」；正式版要逐欄核對。
function findProblem(report, stock) {
  const parts = [report.technical, report.chips];
  if (parts.some((part) => typeof part !== "string") || !report.technical) return "格式不符";
  if (stock.chips && !report.chips) return "缺少籌碼解讀";
  const written = parts.join("\n");
  if (written.length > 1000) return "太長";
  if (FORBIDDEN.test(written)) return "含禁用詞";
  const allowed = new Set([...numbersIn(JSON.stringify(stock)), ...numbersIn("5 20 60 9 3")]);
  const unknown = numbersIn(written).filter((n) => !allowed.has(n));
  return unknown.length ? `數字不在資料中：${unknown.join("、")}` : null;
}

const num = (n) => n.toLocaleString("en-US");
const signed = (n) => (n > 0 ? "+" : "") + num(n);

function format(stock, report) {
  const t = stock.technical, c = stock.chips;
  return [
    `【示範資料，數字為虛構】\n${stock.symbol} ${stock.name}\n資料日 ${stock.as_of}｜收盤 ${num(stock.close)} 元`,
    // 摘要最重要，只用算好的判讀組成，不讓 AI 改寫。
    `摘要：${[t, c].filter(Boolean).map((part) => `${part.reading}。`).join("")}`,
    ...(report ? [] : ["AI 解讀暫時無法提供，以下是原始數據。"]),
    [
      "技術面",
      `20 日均線 ${num(t.ma20)}（${t.ma20_direction}）、60 日均線 ${num(t.ma60)}（${t.ma60_direction}）`,
      `K ${t.k}／D ${t.d}，前一日 K ${t.k_previous}／D ${t.d_previous}`,
      ...(report ? [report.technical] : []),
    ].join("\n"),
    c
      ? [
          "籌碼面",
          `近 5 日外資 ${signed(c.foreign_net_5d_lots)} 張、投信 ${signed(c.trust_net_5d_lots)} 張`,
          `融資 ${num(c.margin_balance_lots)} 張，近 5 日 ${signed(c.margin_change_5d_lots)} 張（${signed(c.margin_change_5d_percent)}%）`,
          ...(report ? [report.chips] : []),
        ].join("\n")
      : "籌碼面\n資料不足",
    "僅供試作，不構成買賣建議。",
  ].join("\n\n");
}
