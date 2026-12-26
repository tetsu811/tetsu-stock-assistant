export const MODEL = "gemini-3.1-flash-lite";
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
// 正常幾秒就回來，卡住時重試比繼續等快。兩次合計要遠低於背景工作的 30 秒上限。
const MAX_ATTEMPTS = 2;

/** 呼叫 Gemini 並回傳符合 schema 的 JSON；逾時或塞車時重試一次。 */
export async function askGemini({ instruction, input, schema, timeoutMs }, apiKey) {
  const body = JSON.stringify({
    model: MODEL,
    store: false,
    system_instruction: instruction,
    input,
    generation_config: { thinking_level: "low" },
    response_format: { type: "text", mime_type: "application/json", schema },
  });
  for (let attempts = 1; ; attempts += 1) {
    try {
      return { ...(await callOnce(body, timeoutMs, apiKey)), attempts };
    } catch (error) {
      if (attempts === MAX_ATTEMPTS || !isTemporary(error)) throw error;
    }
  }
}

const isTemporary = (error) => error.name === "TimeoutError" || error.status >= 500;
/** 等一下再試就可能成功的錯誤，包含額度用完。 */
export const isBusy = (error) => isTemporary(error) || error.status === 429;

async function callOnce(body, timeoutMs, apiKey) {
  const response = await fetch(GEMINI_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey, "Api-Revision": "2026-05-20" },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw Object.assign(new Error(`Gemini HTTP ${response.status}`), { status: response.status });
  const { status, steps, usage } = await response.json();
  if (status !== "completed") throw new Error(`Gemini ${status}`);
  const content = steps.filter((s) => s.type === "model_output").flatMap((s) => s.content);
  return {
    json: JSON.parse(content.filter((c) => c.type === "text").map((c) => c.text).join("")),
    tokens: usage && { input: usage.total_input_tokens, output: usage.total_output_tokens, thought: usage.total_thought_tokens },
  };
}

// JSON.parse 的錯誤訊息會夾帶 AI 回覆的片段，所以只記錄錯誤種類。
export const describeError = (error) => (error.name === "SyntaxError" ? "Gemini 回傳的不是 JSON" : `${error.name}: ${error.message}`.slice(0, 120));
