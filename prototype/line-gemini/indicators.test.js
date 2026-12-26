import assert from "node:assert/strict";
import { test } from "node:test";
import { adjustBars, buildChips, buildTechnical, comparePeers, technicalReading } from "./indicators.js";

const day = (i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
/** 收盤價清單轉成日線；高低價各差 1，漲跌預設等於和前一天的差。 */
const bars = (closes) => closes.map((close, i) => ({
  date: day(i), close, high: close + 1, low: close - 1, volume: 1_000_000, spread: i ? close - closes[i - 1] : 0,
}));
const rising = bars(Array.from({ length: 100 }, (_, i) => i + 101));

test("均線與 KD 用手算得出的數字核對", () => {
  const t = buildTechnical(rising);
  // 收盤 101～200：20 日均線 190.5、60 日均線 170.5；每天 RSV 都是 90。
  assert.deepEqual([t.ma20, t.ma60, t.ma20_direction, t.ma60_direction], [190.5, 170.5, "向上", "向上"]);
  assert.deepEqual([t.k, t.d], [90, 90]);
  assert.match(t.reading, /中期趨勢向上，KD 沒有交叉，KD 在高檔/);
});

test("KD 遞迴：從 50 起算，K 取三分之一 RSV、D 取三分之一 K", () => {
  const flat = bars(Array(70).fill(100));
  const jump = bars([...Array(70).fill(100), 104]);
  assert.deepEqual([buildTechnical(flat).k, buildTechnical(flat).d], [50, 50]);
  // 最後一天 9 日高 105、低 99，RSV = 5/6；K = 50×2/3 + 83.33/3 = 61.1，D = 50×2/3 + 61.11/3 = 53.7。
  const t = buildTechnical(jump);
  assert.deepEqual([t.k, t.d, t.k_previous, t.d_previous], [61.1, 53.7, 50, 50]);
  assert.equal(t.reading, "上升趨勢中，短期動能增強");
});

test("日線不足 65 筆不判讀", () => {
  assert.equal(buildTechnical(rising.slice(-64)), null);
  assert.ok(buildTechnical(rising.slice(-65)));
});

test("九日高低相同時不宣稱 KD 交叉", () => {
  const still = bars(Array(70).fill(100)).map((b) => ({ ...b, high: 100, low: 100 }));
  assert.match(buildTechnical(still).reading, /KD 無法判讀/);
});

test("技術面判讀對照表", () => {
  const cases = [
    ["up", "golden", "上升趨勢中，短期動能增強"],
    ["up", "death", "中期趨勢仍向上，短期動能降溫"],
    ["pullback", "golden", "回檔後短期動能改善"],
    ["down", "golden", "出現短期反彈，中期趨勢尚未翻轉"],
    ["down", "death", "中短期走勢同步偏弱"],
    ["mixed", "none", "均線沒有一致排列，KD 沒有交叉"],
  ];
  for (const [trend, cross, expected] of cases) assert.equal(technicalReading(trend, cross), expected);
});

test("除息後還原股價；停牌日的零價不列入", () => {
  const raw = bars([...Array(50).fill(100), ...Array(20).fill(90)]);
  raw[50].spread = -1; // 除息日的漲跌和前一天收盤對不起來
  raw.splice(60, 0, { ...raw[59], date: "2026-03-01T", close: 0, high: 0, low: 0, spread: 0 });
  const dividends = [{ date: raw[50].date, before_price: 100, reference_price: 90 }];
  const adjusted = adjustBars(raw, dividends);
  assert.equal(adjusted.length, 70);
  assert.ok(adjusted.every((b) => Math.abs(b.close - 90) < 1e-9));
  assert.equal(adjustBars(raw, []), null, "查不到除權息原因就不可比");
  assert.ok(adjustBars(rising, []));
});

const flow = (rows, foreign, trust) => rows.map((b) => ({ date: b.date, foreign, trust }));
const margin = (rows, start, step) => rows.map((b, i) => ({ date: b.date, balance: start + step * i }));

test("籌碼：張數、買超力道、融資變化率", () => {
  const last = rising.slice(-10);
  const c = buildChips(rising, flow(last, 50_000, 10_000), margin(last, 1000, -10));
  assert.deepEqual([c.foreign_net_5d_lots, c.trust_net_5d_lots], [250, 50]);
  assert.deepEqual([c.foreign_strength_5d_percent, c.trust_strength_5d_percent], [5, 1]);
  assert.deepEqual([c.margin_balance_lots, c.margin_change_5d_lots, c.margin_change_5d_percent], [910, -50, -5.21]);
  assert.equal(c.reading, "法人買盤支持上漲");
});

test("籌碼判讀只用需求列出的組合，其餘只列事實", () => {
  const last = rising.slice(-10);
  const read = (foreign, trust, step) => buildChips(rising, flow(last, foreign, trust), margin(last, 1000, step)).reading;
  assert.equal(read(-1000, -1000, 10), "股價與法人方向背離");
  assert.equal(read(1000, -1000, -10), "外資與投信方向不同");
  assert.equal(read(1000, 1000, 10), "法人買超，融資增加");
  const falling = bars(Array.from({ length: 100 }, (_, i) => 300 - i));
  const tail = falling.slice(-10);
  const readFalling = (net, step) => buildChips(falling, flow(tail, net, net), margin(tail, 1000, step)).reading;
  assert.equal(readFalling(1000, -10), "下跌過程出現法人承接");
  assert.equal(readFalling(-1000, 10), "法人賣壓與槓桿風險並存");
});

test("籌碼比股價晚公布時，用雙方都有的最近一天", () => {
  const last = rising.slice(-10);
  const c = buildChips(rising, flow(last.slice(0, 9), 50_000, 0), margin(last, 1000, 10));
  assert.equal(c.as_of, last[8].date);
  assert.equal(buildChips(rising, [], margin(last, 1000, 10)), null);
  assert.equal(buildChips(rising, flow(last.slice(0, 3), 1, 1), margin(last, 1000, 10)), null, "過舊的資料不用");
  const gap = flow(last, 1, 1).filter((_, i) => i !== 7);
  assert.equal(buildChips(rising, gap, margin(last, 1000, 10)), null, "中間缺一天不當成零");
});

test("不能融資的股票仍列法人", () => {
  const c = buildChips(rising, flow(rising.slice(-10), 1000, 1000), []);
  assert.equal(c.margin_balance_lots, null);
  assert.equal(c.reading, "外資與投信同步買超");
});

test("同業中位數不含自己，少於三家不比較", () => {
  const scaled = (k) => bars(rising.map((b) => 1000 + (b.close - 100) * k));
  const peers = { A: scaled(1), B: scaled(2), C: scaled(3) };
  const result = comparePeers(rising, peers);
  assert.deepEqual(result.peers.map((p) => [p.name, p.returns[5]]), [["A", 0.46], ["B", 0.84], ["C", 1.17]]);
  assert.equal(result.as_of, rising.at(-1).date);
  assert.equal(result.returns[5], 2.56); // 200 / 195
  assert.equal(result.median[5], 0.84); // 1200 / 1190
  assert.equal(comparePeers(rising, { A: peers.A, B: peers.B, C: null }), null);
});
