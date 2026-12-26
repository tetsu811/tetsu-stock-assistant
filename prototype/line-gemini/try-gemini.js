// 不經過 LINE，用真實資料產生報告：npm run try -- 2330
import { isListed, openMarket } from "./market.js";
import { MODEL } from "./gemini.js";
import { writeReport } from "./report.js";

const symbol = process.argv[2] ?? "2330";
if (!isListed(symbol) || !process.env.GEMINI_API_KEY) {
  console.error("用法：先在 .dev.vars 填 GEMINI_API_KEY，再執行 npm run try -- 2330");
  process.exit(1);
}
const market = openMarket(process.env.FINMIND_TOKEN);
const stock = await market.loadStock(symbol);
if (!stock) throw new Error(`查不到資料：${JSON.stringify(market.log)}`);
const { text, ...result } = await writeReport(stock, process.env.GEMINI_API_KEY);
console.log(text);
console.log("\n---", MODEL, JSON.stringify({ ...market.log, ...result }));
