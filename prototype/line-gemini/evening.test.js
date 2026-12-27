import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";
import { thermometer } from "./evening.js";
import worker from "./worker.js";

const env = { LINE_CHANNEL_SECRET: "s", LINE_CHANNEL_ACCESS_TOKEN: "t", LINE_USER_ID: "U" + "a".repeat(32), FINMIND_TOKEN: "f", GEMINI_API_KEY: "g" };
// 2026-12-24（四）台北 21:30、22:00、22:30。
const [FIRST, SECOND, LAST] = ["13:30", "14:00", "14:30"].map((t) => Date.parse(`2026-12-24T${t}:00Z`));
const DATES = Array.from({ length: 25 }, (_, i) => new Date(Date.parse("2026-11-30") + i * 86_400_000).toISOString().slice(0, 10));
const index = (close, spread) => DATES.map((date, i) => ({ date, close: i === 24 ? close : 100, spread: i === 24 ? spread : 0, Trading_money: i === 24 ? 6e11 : 8e11 }));
const net = (date, name, buy, sell) => ({ date, name, buy, sell });
const oi = (date, who, long, short) => ({ date, institutional_investors: who, long_open_interest_balance_volume: long, short_open_interest_balance_volume: short });
const market = (above20, above60) => ({ ma20_pct: 46.53, ma20_above: above20, ma20_denominator: 490, ma60_pct: 26.64, ma60_above: above60, ma60_denominator: 488 });
const yahoo = (...close) => ({ chart: { result: [{ timestamp: [1798070400, 1798156800], indicators: { quote: [{ close }] } }] } });
const realFetch = globalThis.fetch, realLog = console.log;
let finmind, web, calls, logs, gemini;

beforeEach(() => {
  calls = []; logs = [];
  gemini = () => ({ summary: "加權與櫃買同漲。外資台指期淨空單增加 881 口，但台幣走升，兩者沒有同步。" });
  finmind = {
    "TaiwanStockPrice TAIEX": index(38040.02, 768.89),
    "TaiwanStockPrice TPEx": index(290.22, 0.28),
    "TaiwanStockTotalInstitutionalInvestors null": [
      net("2026-12-24", "Foreign_Investor", 231e8, 206e8), net("2026-12-24", "Foreign_Dealer_Self", 0, 0), net("2026-12-24", "Investment_Trust", 45e8, 50e8),
      net("2026-12-24", "Dealer_self", 60e8, 45e8), net("2026-12-24", "Dealer_Hedging", 25e8, 20e8),
    ],
    "TaiwanFuturesDaily TX": [
      { date: "2026-12-24", contract_date: "202701", trading_session: "position", close: 38306, volume: 46609 },
      { date: "2026-12-24", contract_date: "202701", trading_session: "after_market", close: 38162, volume: 96609 },
      { date: "2026-12-24", contract_date: "202701/202702", trading_session: "position", close: 90, volume: 99999 },
    ],
    "TaiwanFuturesInstitutionalInvestors TX": [oi("2026-12-23", "外資", 6379, 104982), oi("2026-12-24", "外資", 6071, 105555)],
    "TaiwanFuturesInstitutionalInvestors MTX": [oi("2026-12-24", "自營商", 850, 7300), oi("2026-12-24", "投信", 106, 142), oi("2026-12-24", "外資", 3641, 2254)],
    "TaiwanExchangeRate USD": [{ date: "2026-12-23", spot_buy: 33.05, spot_sell: 33.15 }, { date: "2026-12-24", spot_buy: 32.995, spot_sell: 33.095 }],
    "TaiwanExchangeRate JPY": [{ date: "2026-12-23", spot_buy: 0.2027, spot_sell: 0.2067 }, { date: "2026-12-24", spot_buy: 0.2021, spot_sell: 0.2061 }],
    "USStockPrice ^VIX": [{ date: "2026-12-22", Close: 17.35 }, { date: "2026-12-23", Close: 15.68 }],
  };
  web = {
    market_breadth_ma: { series: [{ date: "2026-12-23", markets: { 上市: market(200, 125), 上櫃: market(100, 77) } }, { date: "2026-12-24", markets: { 上市: market(228, 130), 上櫃: market(110, 80) } }] },
    tw_market_latest: { fear_greed: { score: 54.3 } },
    MI_INDEX: { stat: "OK", tables: [{ title: "漲跌證券數合計", data: [["上漲(漲停)", "5,024(48)", "651(18)"], ["下跌(跌停)", "4,695(139)", "321(1)"], ["持平", "798", "105"]] }] },
    TWTB4U: { stat: "OK", date: "20261224", tables: [{ data: [["2,402,928,000", "30.06", "1", "50.75", "1", "50.88"]] }] },
    tpex_intraday_trading_statistics: [{ Date: "1151224", DayTradingValueOfBuyOfTheMarket: "58.31%", DayTradingValueOfSellsOfTheMarket: "58.42%" }],
    PutCallRatio: [{ Date: "20261224", "PutCallOIRatio%": "59.95" }, { Date: "20261223", "PutCallOIRatio%": "45.46" }],
    "DX-Y.NYB": yahoo(106.37, 106.06),
    sofr: { refRates: [{ effectiveDate: "2026-12-23", percentRate: 4.19 }, { effectiveDate: "2026-12-22", percentRate: 4.17 }] },
    "rel=PRATES": '"Time Period","RESBME_N.D","RESBMS_N.D","RESBM_N.D"\n2026-12-22,,,4.15\n2026-12-23,,,4.15\n2026-12-24,,,4.15\n',
    "id=PCEPILFE": "observation_date,PCEPILFE\n2026-10-01,130.0\n2026-11-01,130.3\n",
    reverserepo: { repo: { operations: [{ operationDate: "2026-12-24", totalAmtAccepted: 850000000 }, { operationDate: "2026-12-23", totalAmtAccepted: 1415000000 }] } },
    ff_calendar: [
      { title: "Core PCE Price Index m/m", country: "USD", date: "2026-12-23T08:30:00-05:00", impact: "High", forecast: "0.2%", previous: "0.3%" },
      { title: "Unemployment Claims", country: "USD", date: "2026-12-24T08:30:00-05:00", impact: "High", forecast: "224K", previous: "220K" },
      { title: "CPI y/y", country: "GBP", date: "2026-12-24T09:30:00-05:00", impact: "High" },
      { title: "Crude Oil Inventories", country: "USD", date: "2026-12-24T10:30:00-05:00", impact: "Low" },
    ],
  };
  console.log = (...a) => logs.push(a.join(" "));
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    calls.push({ url, headers: init.headers, body: init.body && JSON.parse(init.body) });
    if (url.includes("api.line.me")) return Response.json({});
    if (url.includes("generativelanguage")) {
      const answer = gemini();
      return answer ? Response.json({ status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: JSON.stringify(answer) }] }] }) : new Response("busy", { status: 503 });
    }
    if (url.includes("finmindtrade")) {
      const q = new URL(url).searchParams, rows = finmind[`${q.get("dataset")} ${q.get("data_id")}`];
      return rows ? Response.json({ data: rows }) : new Response("no", { status: 500 });
    }
    const key = Object.keys(web).find((k) => decodeURIComponent(url).includes(k));
    if (!key) return new Response("no", { status: 500 });
    return typeof web[key] === "string" ? new Response(web[key]) : Response.json(web[key]);
  };
});
afterEach(() => { globalThis.fetch = realFetch; console.log = realLog; });

const run = (time = FIRST) => worker.scheduled({ scheduledTime: time }, env, {});
const pushes = () => calls.filter((c) => c.url.includes("message/push"));
const pushed = () => pushes()[0].body.messages[0].text;

test("晚報包含每一個要求的項目", async () => {
  await run();
  assert.equal(pushes()[0].body.to, env.LINE_USER_ID);
  for (const part of ["大盤晚報｜2026-12-24", "38,040.02（+2.06%）", "290.22（+0.1%）", "6,000 億", "0.75 倍", "上漲 651／下跌 321／持平 105",
    "台指期 38,306，正價差 265.98 點", "外資 +25 億", "投信 -5 億", "自營商 +20 億", "淨空單 99,484 口，增加 881 口",
    "上市 20MA 228/490（46.5%）、60MA 130/488（26.6%）", "上櫃 20MA 110/490", "上市 50.8%、上櫃 58.4%",
    "Put/Call 未平倉比 59.95%", "VIX 15.68，日變 -1.67（12/23）", "33.095，日變 -0.055（12/24）", "美元/日圓（銀行匯率換算） 161.9，日變 +0.2（12/24）", "106.06",
    "SOFR − IORB +4 個基點（12/23）", "戰略溫度計", "核心 PCE 物價月增率：公布 0.2%，預期 0.2%，前次 0.3%", "初領失業金人數", "不構成買賣建議"]) {
    assert.ok(pushed().includes(part), `${part}\n${pushed()}`);
  }
  assert.ok(!pushed().includes("Crude Oil") && !pushed().includes("英國"));
});

test("溫度計照 Tetsu 公式，缺的項目不計入並回報用了幾項", () => {
  const all = { cnn: 54.3, vix: 14.82, foreign: 253e8, mini: -35.67, up: 876, down: 362, rrpChange: -0.565 };
  assert.deepEqual(thermometer(all), { score: 66, label: "偏多樂觀", used: 6 });
  assert.deepEqual(thermometer({ cnn: 54.3 }), { score: 54.3, label: "中性觀望", used: 1 });
  assert.equal(thermometer({}), null);
});

test("當沖或廣度還沒更新時先等，最後一次照送並標明尚未更新", async () => {
  web.TWTB4U = { stat: "很抱歉，沒有符合條件的資料!" };
  web.market_breadth_ma.series.pop();
  await run(FIRST);
  await run(SECOND);
  assert.equal(pushes().length, 0);
  assert.ok(logs.some((l) => l.includes("waiting")));
  await run(LAST);
  assert.match(pushed(), /站上均線家數：尚未更新/);
  assert.match(pushed(), /上市 尚未更新、上櫃 58.4%/);
});

test("休市，或指數、法人不是當天資料時，最後一次也不送", async () => {
  await run(LAST + 86_400_000);
  finmind["TaiwanStockTotalInstitutionalInvestors null"].forEach((r) => (r.date = "2026-12-23"));
  await run(LAST);
  delete finmind["TaiwanStockPrice TAIEX"];
  await run(LAST);
  assert.equal(pushes().length, 0);
});

test("三次排程用同一個 retry key，LINE 不會重複送", async () => {
  for (const time of [FIRST, SECOND, LAST]) await run(time);
  const keys = new Set(pushes().map((c) => c.headers["X-Line-Retry-Key"]));
  assert.equal(keys.size, 1);
  assert.match([...keys][0], /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
});

test("國外來源失敗不影響推播，只標明未取得", async () => {
  for (const key of ["DX-Y.NYB", "sofr", "rel=PRATES", "ff_calendar", "tw_market_latest", "reverserepo"]) delete web[key];
  delete finmind["TaiwanExchangeRate JPY"];
  await run();
  for (const part of ["美元/日圓（銀行匯率換算）：未取得", "美元指數：未取得", "SOFR − IORB：未取得", "重要數據行程：未取得"]) assert.ok(pushed().includes(part), part);
});

test("新來源的格式改變時，只有該項未取得，並記錄原因", async () => {
  web["rel=PRATES"] = "<!doctype html>";
  web.tpex_intraday_trading_statistics = { message: "changed" };
  await run(LAST);
  assert.match(pushed(), /SOFR − IORB：未取得/);
  assert.match(pushed(), /上市 50.8%、上櫃 尚未更新/);
  const { failed } = JSON.parse(logs.at(-1));
  assert.deepEqual(failed.map((f) => f.split(" ")[0]).sort(), ["iorb", "tpex_daytrade"]);
});

test("日圓、IORB、上櫃當沖不再使用從 Cloudflare 抓不到的來源", async () => {
  await run();
  for (const old of ["JPY=X", "id=IORB", "intraday/stat"]) assert.ok(!calls.some((c) => c.url.includes(old)), old);
});

test("空單與台幣的對照由程式判斷", async () => {
  await run();
  assert.match(pushed(), /淨空單增加 881 口，但台幣走升，兩者沒有同步/);
  gemini = () => null;
  finmind["TaiwanExchangeRate USD"][1].spot_sell = 33.25;
  calls = [];
  await run();
  assert.match(pushed(), /淨空單增加 881 口，台幣也走貶，兩者同步/);
});

test("AI 總結寫錯數字、寫反方向、給建議或推論原因時，改用程式總結", async () => {
  for (const summary of ["外資買超 999 億。", "淨空單從 98,603 降至 99,484。", "建議減碼。", "受 PCE 影響導致台股上漲。", ""]) {
    calls = [];
    gemini = () => ({ summary });
    await run();
    assert.ok(!summary || !pushed().includes(summary), summary);
    assert.match(pushed(), /【今日總結】\n加權與櫃買同漲/);
  }
});

test("外資空單與台幣的關係：寫對的各種說法都接受，寫反就擋下", async () => {
  const start = "外資台指期淨空單增加 881 口，";
  for (const [ending, accepted] of [["但台幣走升，兩者不同步。", true], ["與走升的台幣並未同步。", true], ["台幣也走升，兩者同步。", false], ["台幣走升。", false]]) {
    calls = [];
    gemini = () => ({ summary: `加權與櫃買同步收紅。${start}${ending}` });
    await run();
    assert.equal(pushed().includes(ending), accepted, ending);
  }
  finmind["TaiwanExchangeRate USD"][1].spot_sell = 33.25;
  gemini = () => ({ summary: `${start}和走貶的台幣並未同步。` });
  calls = [];
  await run();
  assert.ok(!pushed().includes("並未同步"));
});

test("公布值的月份對不上時，不冒充是最新結果", async () => {
  web["id=PCEPILFE"] = "observation_date,PCEPILFE\n2026-09-01,130.0\n2026-10-01,130.3\n";
  await run();
  assert.match(pushed(), /核心 PCE 物價月增率：公布值未取得，預期 0.2%/);
});

test("在 LINE 傳「晚報」會回覆最近一份，不用推播額度", async () => {
  const body = JSON.stringify({ events: [{ type: "message", replyToken: "r", timestamp: Date.now(), source: { type: "user", userId: env.LINE_USER_ID }, message: { type: "text", text: "晚報" } }] });
  const pending = [];
  await worker.fetch(new Request("https://w.example/", { method: "POST", body, headers: { "x-line-signature": createHmac("sha256", "s").update(body).digest("base64") } }), env, { waitUntil: (p) => pending.push(p) });
  await Promise.all(pending);
  assert.equal(pushes().length, 0);
  assert.match(calls.find((c) => c.url.includes("message/reply")).body.messages[0].text, /大盤晚報｜2026-12-24/);
});
