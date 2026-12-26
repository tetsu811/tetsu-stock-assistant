// 從證交所與櫃買中心的公開資料更新股名對照表：node update-names.js
import { writeFileSync } from "node:fs";

const get = async (url) => (await fetch(url)).json();
const [twse, tpex] = await Promise.all([
  get("https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL"),
  get("https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes"),
]);
const rows = [...twse.map((r) => [r.Code, r.Name]), ...tpex.map((r) => [r.SecuritiesCompanyCode, r.CompanyName])]
  .map(([code, name]) => [code.trim(), name.trim()])
  .filter(([code]) => /^(\d{4}|00\d{3,4}[A-Z]?|00\d{2,3}[A-Z])$/.test(code));
if (rows.length < 1500) throw new Error(`只抓到 ${rows.length} 檔，不更新`);
writeFileSync(new URL("./stock-names.json", import.meta.url), `${JSON.stringify(Object.fromEntries(rows.sort()), null, 0).replaceAll('","', '",\n"')}\n`);
console.log(`已更新 ${rows.length} 檔`);
