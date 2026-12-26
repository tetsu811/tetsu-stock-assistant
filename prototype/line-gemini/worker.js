import { DEMO_STOCKS } from "./demo-stocks.js";
import { writeReport } from "./report.js";
import { answerScreenshot } from "./screenshot.js";

const HINT = "這是試作版，只有示範資料。請傳 2330（台積電）、2317（鴻海），或一張假的庫存截圖。";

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
      if (event.type === "message" && type === "user" && userId && userId === env.LINE_USER_ID) {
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
  const { type, id, contentProvider } = event.message;
  const isPhoto = type === "image" && contentProvider?.type === "line";
  const stock = type === "text" ? findStock(event.message.text) : null;
  if (!stock && !isPhoto) return line("message/reply", replyBody(event, HINT), env);

  const loading = line("chat/loading/start", { chatId: env.LINE_USER_ID, loadingSeconds: 40 }, env);
  const { text, log } = isPhoto ? await answerScreenshot(id, env) : await answerStock(stock, env);
  await loading;
  const reply_status = await line("message/reply", replyBody(event, text), env);
  console.log(JSON.stringify({
    ...log,
    reply_status,
    since_message_ms: Date.now() - event.timestamp,
  }));
}

async function answerStock(stock, env) {
  const { text, ...result } = await writeReport(stock, env.GEMINI_API_KEY);
  return { text, log: { symbol: stock.symbol, ...result } };
}

function findStock(text) {
  const wanted = text.trim();
  return Object.values(DEMO_STOCKS).find((s) => s.symbol === wanted || s.name === wanted);
}

const replyBody = (event, text) => ({ replyToken: event.replyToken, messages: [{ type: "text", text }] });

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
