import assert from "node:assert/strict";
import { test } from "node:test";
import { parseIorb, parseTpexDayTrading, usdJpy } from "./sources.js";

const rate = (date, spot_buy, spot_sell) => ({ date, spot_buy, spot_sell });

test("美元/日圓用兩個匯率的買賣中間價換算", () => {
  const usd = [rate("2026-12-23", 33.05, 33.15), rate("2026-12-24", 32.995, 33.095)];
  const jpy = [rate("2026-12-23", 0.2027, 0.2067), rate("2026-12-24", 0.2021, 0.2061)];
  assert.deepEqual(usdJpy(usd, jpy), [{ date: "2026-12-23", close: 161.7 }, { date: "2026-12-24", close: 161.9 }]);
});

test("美元/日圓只用兩邊都有報價的日期，查詢失敗時沒有資料", () => {
  const usd = [rate("2026-12-22", 33.05, 33.15), rate("2026-12-23", 33.05, 33.15), rate("2026-12-24", 33.05, 33.15)];
  const jpy = [rate("2026-12-22", 0.2027, 0.2067), rate("2026-12-23", -1, -1)];
  assert.deepEqual(usdJpy(usd, jpy).map((r) => r.date), ["2026-12-22"]);
  assert.deepEqual(usdJpy(null, jpy), []);
  assert.deepEqual(usdJpy(usd, null), []);
});

const FED = `"Series Description","Interest rate on excess reserves (IOER rate)","Interest rate on required reserves (IORR rate)","Interest rate on reserve balances (IORB rate)"
"Unit:","Percent","Percent","Percent"
"Time Period","RESBME_N.D","RESBMS_N.D","RESBM_N.D"
2026-12-23,,,4.15
2026-12-24,,,4.15
`;

test("IORB 依欄位代號讀取，欄位順序改變也不會讀錯", () => {
  const expected = [{ date: "2026-12-23", value: 4.15 }, { date: "2026-12-24", value: 4.15 }];
  assert.deepEqual(parseIorb(FED), expected);
  assert.deepEqual(parseIorb('"Time Period","RESBM_N.D","RESBME_N.D"\r\n2026-12-23,4.15,9\r\n2026-12-24,4.15,9\r\n'), expected);
});

test("IORB 找不到欄位時報錯，空白的日期略過", () => {
  assert.throws(() => parseIorb("<!doctype html>"), /格式不符/);
  assert.deepEqual(parseIorb('"Time Period","RESBM_N.D"\n2026-12-23,\n2026-12-24,4.15\n'), [{ date: "2026-12-24", value: 4.15 }]);
});

const day = (Date, buys, sells) => ({ Date, DayTradingValueOfBuyOfTheMarket: buys, DayTradingValueOfSellsOfTheMarket: sells });

test("上櫃當沖取當天買進與賣出占比的平均", () => {
  const text = JSON.stringify([day("1151223", "52.26%", "52.35%"), day("1151224", "58.31%", "58.42%")]);
  assert.equal(parseTpexDayTrading(text, "2026-12-24"), 58.4);
  assert.equal(parseTpexDayTrading(text, "2026-12-23"), 52.3);
});

test("上櫃當沖沒有當天資料時回傳 null，格式改變時報錯", () => {
  const text = JSON.stringify([day("1151223", "52.26%", "52.35%")]);
  assert.equal(parseTpexDayTrading(text, "2026-12-24"), null);
  assert.throws(() => parseTpexDayTrading(JSON.stringify([day("1151224", "--", "--")]), "2026-12-24"), /格式不符/);
  assert.throws(() => parseTpexDayTrading("{}", "2026-12-24"), /格式不符/);
});
