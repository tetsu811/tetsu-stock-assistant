import { parseAction, runChart, runCheckup } from "./checkup.js";
import { isListed, openMarket, symbolByName } from "./market.js";
import { writeReport } from "./report.js";
import { answerScreenshot } from "./screenshot.js";

const HINT = "請傳上市櫃股票的代號或股名，例如 2330，或傳一張假的庫存截圖。";

export default {
  async fetch(request, env, ctx) {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const body = await request.arrayBuffer();
    if (!(await signedByLine(body, request.headers.get("x-line-signature"), env.LINE_CHANNEL_SECRET))) {
      return new Response(null, { status: 401 });
    }
    const { events = [] } = JSON.parse(new TextDecoder().decode(body));
    for (const event of events) {
      const { type, userId } = event.source ?? {};
      if (["message", "postback"].includes(event.type) && type === "user" && userId && userId === env.LINE_USER_ID) {
        // LINE 要求 2 秒內回應，所以分析放到背景執行（回應後最多 30 秒）。
        ctx.waitUntil(answer(event, env));
      } else {
        console.log("略過：不是本人傳的一對一訊息，請確認 LINE_USER_ID");
      }
    }
    return new Response("ok");
  },
};

async function signedByLine(body, signature, secret) {
  if (!signature || !secret) return false;
  try {
    const algorithm = { name: "HMAC", hash: "SHA-256" };
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), algorithm, false, ["verify"]);
    return await crypto.subtle.verify("HMAC", key, Uint8Array.from(atob(signature), (c) => c.charCodeAt(0)), body);
  } catch {
    return false;
  }
}

async function answer(event, env) {
  const task = findTask(event, env);
  if (!task) return line("message/reply", replyBody(event, [textMessage(HINT)]), env);

  const loading = line("chat/loading/start", { chatId: env.LINE_USER_ID, loadingSeconds: 40 }, env);
  const { messages, log } = await task();
  await loading;
  const reply_status = await line("message/reply", replyBody(event, messages), env);
  console.log(JSON.stringify({ ...log, reply_status, since_message_ms: Date.now() - event.timestamp }));
}

/** 把 LINE 事件對應到要做的事；看不懂的回傳 null。 */
function findTask({ type, message, postback }, env) {
  if (type === "postback") {
    const request = parseAction(postback.data);
    if (!request) return null;
    const { action, holdings } = request;
    if (action === "full") return () => fullReport(holdings[0].symbol, env, holdings[0]);
    return async () => {
      const market = openMarket(env.FINMIND_TOKEN);
      return { messages: await (action === "chart" ? runChart(holdings[0].symbol, market) : runCheckup(holdings, market)), log: { action, holdings: holdings.length, ...market.log } };
    };
  }
  if (message.type === "image" && message.contentProvider?.type === "line") return () => answerScreenshot(message.id, env);
  const symbol = message.type === "text" && findSymbol(message.text.trim());
  return symbol ? () => fullReport(symbol, env) : null;
}

async function fullReport(symbol, env, holding) {
  const market = openMarket(env.FINMIND_TOKEN), started = Date.now();
  const stock = await market.loadStock(symbol);
  const log = { symbol, ...market.log, finmind_ms: Date.now() - started };
  if (!stock) return { messages: [textMessage("目前查不到這檔的資料，請稍後再試。")], log };
  const { text, ...result } = await writeReport(stock, env.GEMINI_API_KEY, holding);
  return { messages: [textMessage(text)], log: { ...log, ...result } };
}

const findSymbol = (text) => (isListed(text.toUpperCase()) ? text.toUpperCase() : symbolByName(text));

const textMessage = (text) => ({ type: "text", text });
const replyBody = (event, messages) => ({ replyToken: event.replyToken, messages });

async function line(path, body, env) {
  try {
    const response = await fetch(`https://api.line.me/v2/bot/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) console.log(`LINE ${path} HTTP ${response.status}`);
    return response.status;
  } catch (error) {
    console.log(`LINE ${path} ${error.name}`);
    return error.name;
  }
}
