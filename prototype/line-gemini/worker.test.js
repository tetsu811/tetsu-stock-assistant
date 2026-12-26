import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";
import { openMarket } from "./market.js";
import worker from "./worker.js";

const OWNER = "U" + "a".repeat(32);
const env = {
  LINE_CHANNEL_SECRET: "test-secret",
  LINE_CHANNEL_ACCESS_TOKEN: "test-line-token",
  LINE_USER_ID: OWNER,
  GEMINI_API_KEY: "test-gemini-key",
  FINMIND_TOKEN: "test-finmind-token",
};

// 假的 FinMind：80 個交易日，每天漲 1 元，最後一天跳漲；2317 沒有籌碼資料。
const DAYS = Array.from({ length: 80 }, (_, i) => new Date(Date.now() - (80 - i) * 86_400_000).toISOString().slice(0, 10));
const CLOSES = DAYS.map((_, i) => 1000 + i - (i >= 76 && i < 79 ? 8 : 0));
const FINMIND = {
  TaiwanStockPrice: () => DAYS.map((date, i) => ({
    date, close: CLOSES[i], max: CLOSES[i] + 2, min: CLOSES[i] - 2, Trading_Volume: 10_000_000, spread: i ? CLOSES[i] - CLOSES[i - 1] : 0,
  })),
  TaiwanStockInstitutionalInvestorsBuySellWide: (id) => (id === "2317" ? [] : DAYS.slice(-10).map((date) => ({
    date, Foreign_Investor_buy: 4_000_000, Foreign_Investor_sell: 350_000, Investment_Trust_buy: 300_000, Investment_Trust_sell: 36_000,
  }))),
  TaiwanStockMarginPurchaseShortSale: () => DAYS.slice(-10).map((date, i) => ({ date, MarginPurchaseTodayBalance: 25_000 - 172 * i })),
  TaiwanStockDividendResult: () => [],
};
const fakeFinmind = (url) => {
  const query = new URL(url).searchParams;
  return Response.json({ msg: "success", status: 200, data: FINMIND[query.get("dataset")](query.get("data_id")) });
};
globalThis.fetch = async (url) => fakeFinmind(url);
const STOCK = await openMarket().loadStock("2330");
const T = STOCK.technical, close = STOCK.close.toLocaleString("en-US");
const GOOD = {
  technical: `收盤 ${close} 元高於 20 日均線 ${T.ma20} 元，K 值 ${T.k}、D 值 ${T.d}。`,
  chips: "外資近 5 日買超 18,250 張，融資減少 860 張。",
};
const IMAGE = new Uint8Array([255, 216, 255, 0, 1]);
const HOLDING = { name: "台積電", symbol: null, cost: 980.5, pnl: 104500, pnl_percent: 10.66 };
const realLog = console.log;
let calls, logs, gemini, image, finmind;

const geminiSays = (report) => () =>
  Response.json({
    status: "completed",
    steps: [
      { type: "thought", signature: "x" },
      { type: "model_output", content: [{ type: "text", text: JSON.stringify(report) }] },
    ],
  });

beforeEach(() => {
  calls = [];
  logs = [];
  gemini = geminiSays(GOOD);
  finmind = fakeFinmind;
  image = () => new Response(IMAGE, { headers: { "Content-Type": "image/jpeg" } });
  console.log = (...args) => logs.push(args.join(" "));
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init.headers, body: init.body && JSON.parse(init.body) });
    if (String(url).includes("finmindtrade")) return finmind(url);
    if (String(url).includes("/content")) return image();
    return String(url).includes("generativelanguage") ? gemini() : Response.json({});
  };
});
afterEach(() => {
  console.log = realLog;
});

const message = (text, userId = OWNER) => ({
  type: "message",
  replyToken: "reply-1",
  timestamp: Date.now(),
  source: { type: "user", userId },
  message: text === null ? { type: "sticker", id: "1" } : { type: "text", text },
});

async function send(events, { signature, environment = env } = {}) {
  const body = JSON.stringify({ destination: "Ubot", events });
  signature ??= createHmac("sha256", env.LINE_CHANNEL_SECRET).update(body).digest("base64");
  const pending = [];
  const response = await worker.fetch(
    new Request("https://worker.example/", { method: "POST", headers: { "x-line-signature": signature }, body }),
    environment,
    { waitUntil: (p) => pending.push(p) },
  );
  await Promise.all(pending);
  return response;
}

const to = (part) => calls.filter((c) => c.url.includes(part));
const replyText = () => to("/message/reply")[0].body.messages[0].text;

test("傳代號會收到真實資料的報告，並標明來源與日期", async () => {
  assert.equal((await send([message(" 2330 ")])).status, 200);
  assert.equal(to("/message/reply")[0].body.replyToken, "reply-1");
  for (const part of ["2330 台積電", "FinMind", STOCK.as_of, close, "+18,250 張", "+36.5%", GOOD.technical, GOOD.chips, "不構成買賣建議"]) {
    assert.ok(replyText().includes(part), part);
  }
});

test("傳股名也查得到", async () => {
  await send([message("台積電")]);
  assert.match(replyText(), /2330 台積電/);
});

test("Gemini 不儲存內容，也收不到 LINE 身分與憑證", async () => {
  await send([message("2330")]);
  const [call] = to("generativelanguage");
  assert.equal(call.body.store, false);
  assert.equal(call.headers["x-goog-api-key"], env.GEMINI_API_KEY);
  assert.ok(!call.url.includes(env.GEMINI_API_KEY));
  const sent = JSON.stringify(call.body);
  for (const secret of [OWNER, env.LINE_CHANNEL_ACCESS_TOKEN, env.LINE_CHANNEL_SECRET, "reply-1"]) {
    assert.ok(!sent.includes(secret));
  }
});

test("AI 寫出資料裡沒有的數字時，只回數據", async () => {
  gemini = geminiSays({ ...GOOD, technical: "目標價 1,300 元。" });
  await send([message("2330")]);
  assert.ok(!replyText().includes("1,300"));
  assert.ok(replyText().includes(close));
  assert.match(replyText(), /AI 解讀暫時無法提供/);
});

test("AI 提到 KD(9,3,3) 不算錯誤數字", async () => {
  gemini = geminiSays({ ...GOOD, technical: `KD(9,3,3) 的 K 值為 ${T.k}。` });
  await send([message("2330")]);
  assert.match(replyText(), /KD\(9,3,3\)/);
});

test("AI 把升降寫反時，只回數據", async () => {
  assert.ok(T.k > T.k_previous);
  const wrong = [`K值由${T.k}上升至${T.k_previous}`, `K 值從 ${T.k_previous} 下滑至 ${T.k}`, `K 值從前一天的 ${T.k} 上升到 ${T.k_previous}`];
  for (const technical of wrong) {
    calls = [];
    gemini = geminiSays({ ...GOOD, technical });
    await send([message("2330")]);
    assert.match(replyText(), /AI 解讀暫時無法提供/, technical);
  }
  for (const technical of [`K 值從 ${T.k_previous} 上升至 ${T.k}。`, `K 值由 ${T.k} 下滑至 ${T.k_previous}。`]) {
    calls = [];
    gemini = geminiSays({ ...GOOD, technical });
    await send([message("2330")]);
    assert.ok(replyText().includes(technical), technical);
  }
});

test("AI 給買賣或停損指令時，只回數據", async () => {
  gemini = geminiSays({ ...GOOD, technical: "建議跌破月線停損。" });
  await send([message("2330")]);
  assert.ok(!replyText().includes("停損"));
});

test("一句話摘要由程式產生，AI 寫的摘要不採用", async () => {
  gemini = geminiSays({ ...GOOD, summary: "動能持平。" });
  await send([message("2330")]);
  assert.match(replyText(), new RegExp(`摘要：${T.reading}。${STOCK.chips.reading}。`));
  assert.ok(!replyText().includes("動能持平"));
  assert.ok(!("summary" in to("generativelanguage")[0].body.response_format.schema.properties));

  calls = [];
  gemini = () => new Response("quota", { status: 429 });
  await send([message("2317")]);
  assert.match(replyText(), new RegExp(`摘要：${T.reading}。籌碼面資料不足。\\n`));
});

test("Gemini 失敗或格式不對時，仍回數據", async () => {
  const failures = [
    () => new Response("quota", { status: 429 }),
    () => Response.json({ status: "failed", steps: [] }),
    geminiSays({ chips: "只有籌碼" }),
    () => { throw new Error("timeout"); },
  ];
  for (const failure of failures) {
    calls = [];
    gemini = failure;
    await send([message("2330")]);
    assert.match(replyText(), /AI 解讀暫時無法提供/);
  }
});

test("Gemini 逾時或塞車時重試一次", async () => {
  const hiccups = [
    () => { throw new DOMException("slow", "TimeoutError"); },
    () => new Response("busy", { status: 503 }),
  ];
  for (const hiccup of hiccups) {
    calls = [];
    gemini = () => (to("generativelanguage").length === 1 ? hiccup() : geminiSays(GOOD)());
    await send([message("2330")]);
    assert.ok(replyText().includes(GOOD.technical));
    assert.equal(JSON.parse(logs.at(-1)).attempts, 2);
  }
});

test("最多試兩次；額度用完或 key 錯誤不重試", async () => {
  for (const [status, expected] of [[503, 2], [429, 1], [400, 1]]) {
    calls = [];
    gemini = () => new Response("no", { status });
    await send([message("2330")]);
    assert.equal(to("generativelanguage").length, expected);
    assert.equal(to("/message/reply").length, 1);
  }
});

test("缺籌碼資料時顯示資料不足，不採用 AI 寫的籌碼", async () => {
  gemini = geminiSays({ technical: `收盤 ${close} 元。`, chips: "法人持續買進。" });
  await send([message("2317")]);
  assert.match(replyText(), /籌碼面\n資料不足/);
  assert.ok(!replyText().includes("法人持續買進"));
});

test("查不到的股票與貼圖只回提示，不呼叫 Gemini", async () => {
  for (const text of ["9999", "constructor", null]) {
    calls = [];
    await send([message(text)]);
    assert.match(replyText(), /2330/);
    assert.equal(to("generativelanguage").length, 0);
  }
});

const photo = (provider = "line") => ({
  ...message("x"),
  message: { type: "image", id: "123", contentProvider: { type: provider } },
});

test("傳截圖會列出讀到的股票，請本人確認", async () => {
  gemini = geminiSays({ holdings: [HOLDING, { ...HOLDING, name: "鴻海", cost: 212.35, pnl: -27700, pnl_percent: -6.52 }] });
  await send([photo()]);
  assert.equal(to("/content")[0].url, "https://api-data.line.me/v2/bot/message/123/content");
  assert.equal(to("/content")[0].headers.Authorization, "Bearer test-line-token");
  const [{ body }] = to("generativelanguage");
  assert.equal(body.store, false);
  assert.deepEqual(body.input.find((part) => part.type === "image"), {
    type: "image", mime_type: "image/jpeg", data: Buffer.from(IMAGE).toString("base64"),
  });
  for (const part of ["台積電（2330）", "980.5", "+104,500", "+10.66%", "鴻海（2317）", "-27,700", "-6.52%", "假截圖"]) {
    assert.ok(replyText().includes(part), part);
  }
});

test("看不清楚的欄位不補數字，對不上的股票不猜代號", async () => {
  gemini = geminiSays({ holdings: [
    { ...HOLDING, cost: null },
    { name: "國泰永續高股", symbol: null, cost: 21.87, pnl: null, pnl_percent: null },
    { ...HOLDING, name: "鴻海", symbol: "2330" },
  ] });
  await send([photo()]);
  assert.match(replyText(), /台積電（2330）\n成本 看不清楚/);
  assert.match(replyText(), /國泰永續高股（查不到代號）\n成本 21\.87｜損益 看不清楚/);
  assert.match(replyText(), /鴻海（查不到代號）/);
});

test("超過五檔只列前五檔", async () => {
  gemini = geminiSays({ holdings: Array(6).fill(HOLDING) });
  await send([photo()]);
  assert.match(replyText(), /讀到 6 檔.*前 5 檔/);
  assert.equal(replyText().match(/台積電/g).length, 5);
});

test("截圖讀不到股票、下載失敗、太大、Gemini 失敗時，請本人重傳", async () => {
  const good = image;
  const cases = [
    [good, geminiSays({ holdings: [] })],
    [good, geminiSays({ holdings: "x" })],
    [good, geminiSays({ holdings: [{ ...HOLDING, cost: "980.5" }] })],
    [good, () => new Response("no", { status: 400 })],
    [() => new Response("no", { status: 404 }), good],
    [() => new Response(new Uint8Array(5_000_001)), good],
  ];
  for (const [nextImage, nextGemini] of cases) {
    calls = [];
    [image, gemini] = [nextImage, nextGemini];
    await send([photo()]);
    assert.match(replyText(), /讀不到庫存/);
  }
  calls = [];
  await send([photo("external")]);
  assert.equal(to("/content").length, 0);
});

test("Gemini 塞車、逾時或額度用完時，說明是 AI 忙線，不怪截圖不清楚", async () => {
  const busy = [
    () => new Response("busy", { status: 503 }),
    () => new Response("quota", { status: 429 }),
    () => { throw new DOMException("slow", "TimeoutError"); },
  ];
  for (const failure of busy) {
    calls = [];
    gemini = failure;
    await send([photo()]);
    assert.match(replyText(), /AI 目前忙線.*不是截圖的問題/);
    assert.ok(!replyText().includes("清楚"));
  }
});

test("截圖的記錄不含持股內容", async () => {
  gemini = geminiSays({ holdings: [HOLDING] });
  await send([photo()]);
  const entry = JSON.parse(logs.at(-1));
  assert.equal(entry.holdings, 1);
  assert.equal(entry.image_bytes, IMAGE.length);
  for (const secret of ["台積電", "980.5", "104500"]) assert.ok(!logs.join().includes(secret));
});

const tap = (data) => ({ ...message("x"), type: "postback", message: undefined, postback: { data } });
const buttonsIn = (call) => call.body.messages[0].quickReply?.items.map((i) => i.action) ?? [];

test("截圖確認後按按鈕，不呼叫 AI 就回多檔摘要", async () => {
  gemini = geminiSays({ holdings: [HOLDING, { ...HOLDING, name: "國泰永續高股" }] });
  await send([photo()]);
  const buttons = buttonsIn(to("/message/reply")[0]);
  assert.deepEqual(buttons.map((b) => b.label), ["只分析股票", "加入成本與損益"]);
  assert.match(replyText(), /查不到代號的股票不會分析/);

  calls = [];
  await send([tap(buttons[1].data)]);
  assert.equal(to("generativelanguage").length, 0);
  assert.match(JSON.stringify(to("/message/reply")[0].body.messages), /收盤高於成本 [\d.]+%/);
  assert.ok(!logs.join().includes("980.5"));
});

test("看完整會附上成本，但成本與損益不傳給 Gemini", async () => {
  await send([tap('{"a":"full","h":[["2330",980.5,104500,10.66]]}')]);
  assert.match(replyText(), /你的持股\n成本 980\.5，收盤高於成本 [\d.]+%/);
  assert.ok(replyText().includes(GOOD.technical));
  const sent = JSON.stringify(to("generativelanguage")[0].body);
  for (const secret of ["980.5", "104500", "10.66"]) assert.ok(!sent.includes(secret), secret);
});

test("全部查不到代號時不給按鈕；別人的或看不懂的按鈕不分析", async () => {
  gemini = geminiSays({ holdings: [{ ...HOLDING, name: "國泰永續高股" }] });
  await send([photo()]);
  assert.equal(buttonsIn(to("/message/reply")[0]).length, 0);
  calls = [];
  await send([tap("???")]);
  assert.match(replyText(), /2330/);
  calls = [];
  await send([{ ...tap('{"a":"full","h":[["2330",1,1,1]]}'), source: { type: "user", userId: "U" + "b".repeat(32) } }]);
  assert.equal(calls.length, 0);
});

test("FinMind 失敗時照實說明，不呼叫 Gemini；token 只傳給 FinMind", async () => {
  await send([message("2330")]);
  for (const call of calls) assert.equal(JSON.stringify(call).includes(env.FINMIND_TOKEN), call.url.includes("finmindtrade"));
  assert.ok(to("finmindtrade").every((c) => !c.url.includes(env.FINMIND_TOKEN)));

  calls = [];
  finmind = () => new Response("limit", { status: 402 });
  await send([message("2330")]);
  assert.match(replyText(), /目前查不到這檔的資料/);
  assert.equal(to("generativelanguage").length, 0);
  assert.equal(JSON.parse(logs.at(-1)).finmind_error, "FinMind HTTP 402");
});

test("只有籌碼查詢失敗時，技術面照常提供", async () => {
  finmind = (url) => (url.includes("Institutional") ? new Response("no", { status: 500 }) : fakeFinmind(url));
  gemini = geminiSays({ technical: `收盤 ${close} 元。`, chips: "" });
  await send([message("2330")]);
  assert.match(replyText(), /籌碼面\n資料不足/);
  assert.match(replyText(), /20 日均線/);
});

const FIVE = ["2330", "2317", "2454", "2308", "2881"];
const asked = () => to("finmindtrade").map((c) => new URL(c.url).searchParams);

test("五檔健診只回摘要，不抓同業", async () => {
  await send([tap(JSON.stringify({ a: "checkup", h: FIVE.map((s, i) => [s, null, i - 2, null]) }))]);
  assert.equal(to("/message/reply")[0].body.messages.length, 1);
  assert.deepEqual([...new Set(asked().map((q) => q.get("data_id")))], FIVE);
  assert.equal(asked().length, 15);
});

test("點同業比較只抓那一檔與同業的股價，天數較短", async () => {
  await send([tap('{"a":"chart","h":[["2330",null,null,null]]}')]);
  assert.match(JSON.stringify(to("/message/reply")[0].body.messages), /聯電.*世界.*力積電/);
  assert.ok(asked().every((q) => q.get("dataset") === "TaiwanStockPrice"));
  assert.equal(asked().length, 4);
  assert.ok(asked().every((q) => Date.now() - Date.parse(q.get("start_date")) < 115 * 86_400_000));
});

test("比較圖沒有足夠資料時照實說明", async () => {
  finmind = () => new Response("no", { status: 500 });
  await send([tap('{"a":"chart","h":[["2330",null,null,null]]}')]);
  assert.match(replyText(), /可比同業資料不足/);
});

test("簽章錯誤就拒絕", async () => {
  for (const signature of ["", "AAAA", "%%%"]) {
    assert.equal((await send([message("2330")], { signature })).status, 401);
  }
  assert.equal(calls.length, 0);
});

test("不是本人、群組訊息、沒設定本人 ID，都不回應", async () => {
  await send([message("2330", "U" + "b".repeat(32))]);
  await send([{ ...message("2330"), source: { type: "group", userId: OWNER } }]);
  const { LINE_USER_ID, ...unset } = env;
  await send([{ ...message("2330"), source: { type: "user" } }], { environment: unset });
  assert.equal(calls.length, 0);
  assert.equal(logs.length, 3);
  assert.ok(logs.every((l) => l.includes("LINE_USER_ID") && !l.includes(OWNER)));
});

test("LINE 後台的 Verify（沒有事件）回 200", async () => {
  assert.equal((await send([])).status, 200);
  assert.equal(calls.length, 0);
});

test("記錄耗時，但不記錄憑證與本人 ID", async () => {
  await send([message("2330")]);
  const entry = JSON.parse(logs.at(-1));
  assert.equal(entry.ai, "ok");
  assert.equal(typeof entry.gemini_ms, "number");
  assert.equal(typeof entry.since_message_ms, "number");
  for (const secret of Object.values(env)) assert.ok(!logs.join().includes(secret));
});
