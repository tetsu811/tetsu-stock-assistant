// 不經過 LINE，直接看 Gemini 寫出來的報告：npm run try -- 2330
import { DEMO_STOCKS } from "./demo-stocks.js";
import { MODEL } from "./gemini.js";
import { writeReport } from "./report.js";

const stock = DEMO_STOCKS[process.argv[2] ?? "2330"];
if (!stock || !process.env.GEMINI_API_KEY) {
  console.error("用法：先在 .dev.vars 填 GEMINI_API_KEY，再執行 npm run try -- 2330（或 2317）");
  process.exit(1);
}
const { text, ...result } = await writeReport(stock, process.env.GEMINI_API_KEY);
console.log(text);
console.log("\n---", MODEL, JSON.stringify(result));
