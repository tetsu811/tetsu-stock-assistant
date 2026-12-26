import assert from "node:assert/strict";
import { test } from "node:test";
import { chartMessage, confirmButtons, costLine, parseAction, summaryMessage } from "./checkup.js";
import { TEST_STOCKS } from "./test-stocks.js";

const holding = (symbol, pnl = null, pnl_percent = null, cost = null) => ({ symbol, cost, pnl, pnl_percent });
test("成本與損益依截圖有的內容呈現，不反推成本", () => {
  assert.equal(costLine(holding("2330", 104500, 10.66, 980.5), 1085), "成本 980.5，收盤高於成本 10.66%｜截圖損益 +104,500（+10.66%）");
  assert.equal(costLine(holding("2317", null, null, 212.35), 198.5), "成本 212.35，收盤低於成本 6.52%");
  assert.equal(costLine(holding("2330", 104500), 1085), "截圖損益 +104,500");
  assert.equal(costLine(holding("2330"), 1085), null);
  assert.equal(costLine(holding("2330", null, null, 0), 1085), null);
});

test("確認按鈕帶著持股內容，可以還原，且不超過 LINE 的 300 字", () => {
  const holdings = ["2330", "2317", "2454", "2308", "2603"].map((s) => holding(s, -12345678, -10.66, 12345.6789));
  const [stocksOnly, withCost] = confirmButtons(holdings).items.map((item) => item.action);
  assert.ok(withCost.data.length <= 300, String(withCost.data.length));
  assert.deepEqual(parseAction(withCost.data), { action: "checkup", holdings });
  assert.deepEqual(parseAction(stocksOnly.data), { action: "checkup", holdings: holdings.map((h) => holding(h.symbol)) });
});

test("看不懂的按鈕內容一律忽略", () => {
  const bad = ["", "x", "null", "{}", '{"a":"checkup","h":[]}', '{"a":"checkup","h":[["9999",1,1,1]]}',
    '{"a":"checkup","h":[["2330","1",1,1]]}', '{"a":"other","h":[["2330",1,1,1]]}', '{"a":"full","h":[["constructor",1,1,1]]}'];
  for (const data of bad) assert.equal(parseAction(data), null, data);
});


const buttonsOf = (message) => findAll(message, (x) => x.type === "postback").map((b) => parseAction(b.data));

test("健診摘要的每一檔都有看完整與同業比較", () => {
  const holdings = [holding("2330", 104500, 10.66, 980.5), holding("2317", -27700, -6.52, 212.35)];
  const message = summaryMessage(holdings, TEST_STOCKS);
  const all = JSON.stringify(message);
  for (const part of ["FinMind", "2026-12-24", "上升趨勢中", "均線方向不一致", "收盤高於成本 10.66%", "不構成買賣建議"]) {
    assert.ok(all.includes(part), part);
  }
  assert.deepEqual(buttonsOf(message), holdings.flatMap((h) => [
    { action: "full", holdings: [h] }, { action: "chart", holdings: [holding(h.symbol)] },
  ]));
});

test("沒有同業名單的股票註明原因；查不到的股票照實說明", () => {
  const message = summaryMessage([holding("0050"), holding("2330")], { "0050": TEST_STOCKS["0050"], "2330": null });
  assert.match(JSON.stringify(message), /元大台灣50 0050.*還沒有同業名單.*台積電 2330.*目前查不到這檔的資料/);
  assert.deepEqual(buttonsOf(message).map((b) => b.action), ["full"]);
});

test("比較圖每個期間都列出自己、每家同業與中位數，長條依比例", () => {
  const chart = chartMessage("2330", {
    as_of: "2026-12-24",
    returns: { 5: 2, 20: -4, 60: 10 },
    peers: [{ name: "聯電", returns: { 5: 1, 20: -8, 60: 20 } }, { name: "世界", returns: { 5: 3, 20: 0, 60: 5 } }, { name: "力積電", returns: { 5: -1, 20: -2, 60: 1 } }],
    median: { 5: 1, 20: -2, 60: 5 },
  });
  const texts = findAll(chart, (x) => x.type === "text").map((x) => x.text);
  for (const name of ["台積電", "聯電", "世界", "力積電", "同業中位數"]) assert.equal(texts.filter((t) => t === name).length, 3, name);
  assert.ok(texts.includes("領先同業中位數 1 個百分點") && texts.includes("落後同業中位數 2 個百分點"));
  const widths = findAll(chart, (x) => typeof x.width === "string" && x.width.endsWith("%")).map((x) => parseFloat(x.width));
  assert.equal(widths.length, 15);
  assert.equal(Math.max(...widths), 100);
  assert.ok(widths.includes(50) && Math.min(...widths) > 0);
});

function findAll(value, match) {
  if (!value || typeof value !== "object") return [];
  return [...(match(value) ? [value] : []), ...Object.values(value).flatMap((v) => findAll(v, match))];
}
