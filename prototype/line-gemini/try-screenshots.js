// 用真的 Gemini 讀假截圖，逐欄和標準答案比對：npm run try-screenshots
import { readFileSync } from "node:fs";
import { readScreenshot } from "./screenshot.js";

const folder = new URL("./fake-screenshots/", import.meta.url);
const expected = JSON.parse(readFileSync(new URL("expected.json", folder)));
let right = 0, total = 0;
await Promise.all(Object.entries(expected).map(async ([file, answers]) => {
  const started = Date.now();
  try {
    const { holdings, tokens, attempts } = await readScreenshot(readFileSync(new URL(file, folder)), "image/png", process.env.GEMINI_API_KEY);
    const wrong = [];
    answers.forEach((answer, i) => Object.entries(answer).forEach(([field, value]) => {
      total += 1;
      if (holdings[i]?.[field] === value) right += 1;
      else wrong.push(`${answer.name} ${field}：應為 ${value}，讀成 ${holdings[i]?.[field]}`);
    }));
    if (holdings.length !== answers.length) wrong.push(`應有 ${answers.length} 檔，讀到 ${holdings.length} 檔`);
    console.log(file, `${Date.now() - started} ms`, JSON.stringify({ attempts, ...tokens }), wrong.length ? wrong : "全對");
  } catch (error) {
    total += answers.length * 5;
    console.log(file, "失敗", error.message);
  }
}));
console.log(`正確欄位 ${right}/${total}`);
