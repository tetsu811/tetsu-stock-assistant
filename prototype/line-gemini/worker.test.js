import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";
import worker from "./worker.js";

const OWNER = "U" + "a".repeat(32);
const env = {
  LINE_CHANNEL_SECRET: "test-secret",
  LINE_CHANNEL_ACCESS_TOKEN: "test-line-token",
  LINE_USER_ID: OWNER,
  GEMINI_API_KEY: "test-gemini-key",
};
const GOOD = {
  technical: "收盤 1,085 元高於 20 日均線 1,062.5 元，K 值 68.4 向上穿越 D 值 63.1。",
  chips: "外資近 5 日買超 18,250 張，融資減少 860 張，約 3.42%。",
};
const IMAGE = new Uint8Array([255, 216, 255, 0, 1]);
const HOLDING = { name: "台積電", symbol: null, cost: 980.5, pnl: 104500, pnl_percent: 10.66 };
const realFetch = globalThis.fetch;
const realLog = console.log;
let calls, logs, gemini, image;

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
  image = () => new Response(IMAGE, { headers: { "Content-Type": "image/jpeg" } });
  console.log = (...args) => logs.push(args.join(" "));
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init.headers, body: init.body && JSON.parse(init.body) });
    if (String(url).includes("/content")) return image();
    return String(url).includes("generativelanguage") ? gemini() : Response.json({});
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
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

test("傳代號會收到標明示範資料的報告", async () => {
  assert.equal((await send([message(" 2330 ")])).status, 200);
  assert.equal(to("/message/reply")[0].body.replyToken, "reply-1");
  for (const part of ["2330 台積電", "示範資料", "2026-12-24", "1,085", GOOD.technical, GOOD.chips, "不構成買賣建議"]) {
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
  assert.match(replyText(), /1,085/);
  assert.match(replyText(), /AI 解讀暫時無法提供/);
});

test("AI 提到 KD(9,3,3) 不算錯誤數字", async () => {
  gemini = geminiSays({ ...GOOD, technical: "KD(9,3,3) 的 K 值為 68.4。" });
  await send([message("2330")]);
  assert.match(replyText(), /KD\(9,3,3\)/);
});

test("AI 給買賣或停損指令時，只回數據", async () => {
  gemini = geminiSays({ ...GOOD, technical: "建議跌破月線停損。" });
  await send([message("2330")]);
  assert.ok(!replyText().includes("停損"));
});

test("一句話摘要由程式產生，AI 寫的摘要不採用", async () => {
  gemini = geminiSays({ ...GOOD, summary: "動能持平。" });
  await send([message("2330")]);
  assert.match(replyText(), /摘要：上升趨勢中，短期動能增強。法人買盤支持上漲。/);
  assert.ok(!replyText().includes("動能持平"));
  assert.ok(!("summary" in to("generativelanguage")[0].body.response_format.schema.properties));

  calls = [];
  gemini = () => new Response("quota", { status: 429 });
  await send([message("2317")]);
  assert.match(replyText(), /摘要：均線方向不一致，K、D 值同步下滑。\n/);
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
  gemini = geminiSays({ technical: "收盤 198.5 元。", chips: "法人持續買進。" });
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

test("截圖的記錄不含持股內容", async () => {
  gemini = geminiSays({ holdings: [HOLDING] });
  await send([photo()]);
  const entry = JSON.parse(logs.at(-1));
  assert.equal(entry.holdings, 1);
  assert.equal(entry.image_bytes, IMAGE.length);
  for (const secret of ["台積電", "980.5", "104500"]) assert.ok(!logs.join().includes(secret));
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
