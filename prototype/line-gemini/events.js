// 美國重要數據的公布時間、預期值與實際值。行程來自 Forex Factory（非官方，只有本週日到週六），實際值來自 FRED。
const HOUR = 3_600_000;

const change = (from, to) => `${(((to / from) - 1) * 100).toFixed(1)}%`;
const monthly = (v) => v.length >= 2 && change(v.at(-2), v.at(-1));
const yearly = (v) => v.length >= 13 && change(v.at(-13), v.at(-1));
// 行程上的名稱 → 中文、FRED 序列、算法。沒有序列的只列預期值。
const KNOWN = {
  "CPI m/m": ["CPI 月增率", "CPIAUCSL", monthly],
  "CPI y/y": ["CPI 年增率", "CPIAUCNS", yearly],
  "Core CPI m/m": ["核心 CPI 月增率", "CPILFESL", monthly],
  "Core CPI y/y": ["核心 CPI 年增率", "CPILFENS", yearly],
  "PPI m/m": ["PPI 月增率", "PPIFIS", monthly],
  "Core PCE Price Index m/m": ["核心 PCE 物價月增率", "PCEPILFE", monthly],
  "Non-Farm Employment Change": ["非農就業人數", "PAYEMS", (v) => v.length >= 2 && `${v.at(-1) - v.at(-2)}K`],
  "Unemployment Rate": ["失業率", "UNRATE", (v) => v.length > 0 && `${v.at(-1).toFixed(1)}%`],
  "Unemployment Claims": ["初領失業金人數"],
  "Federal Funds Rate": ["聯準會利率決議"],
  "FOMC Statement": ["聯準會會後聲明"],
  "FOMC Press Conference": ["聯準會主席記者會"],
  "Final GDP q/q": ["GDP 季增年率（終值）"],
  "Prelim GDP q/q": ["GDP 季增年率（修正值）"],
  "Advance GDP q/q": ["GDP 季增年率（初值）"],
  "Retail Sales m/m": ["零售銷售月增率"],
  "ISM Manufacturing PMI": ["ISM 製造業 PMI"],
  "ISM Services PMI": ["ISM 服務業 PMI"],
  "CB Consumer Confidence": ["消費者信心指數"],
};

/** get(name, url, parse) 失敗時回傳 null。回傳 null 代表行程整份沒取得。 */
export async function loadEvents(get, since, now) {
  const calendar = await get("calendar", "https://nfs.faireconomy.media/ff_calendar_thisweek.json", JSON.parse);
  if (!Array.isArray(calendar)) return null;
  const events = calendar
    .filter((e) => e.country === "USD" && KNOWN[e.title] && ["High", "Medium"].includes(e.impact))
    .map((e) => ({ title: e.title, name: KNOWN[e.title][0], at: Date.parse(e.date), forecast: e.forecast, previous: e.previous }))
    .sort((a, b) => a.at - b.at);
  const released = events.filter((e) => e.at >= since && e.at < now);
  await Promise.all(released.map(async (e) => (e.actual = await loadActual(get, e))));
  return {
    released,
    upcoming: events.filter((e) => e.at >= now && e.at < now + 24 * HOUR),
    // 行程檔只從本週日開始，連假或週一回看上週五時會有缺口。
    incomplete: calendar.length > 0 && since < Math.min(...calendar.map((e) => Date.parse(e.date))) - 24 * HOUR,
  };
}

async function loadActual(get, { title, at }) {
  const [, series, compute] = KNOWN[title];
  if (!series) return null;
  const start = new Date(at - 430 * 24 * HOUR).toISOString().slice(0, 10);
  const rows = await get(series, `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${series}&cosd=${start}`, parseCsv);
  // 這些數據都是公布前一個月的統計；月份不符代表 FRED 還沒更新。
  const released = new Date(at);
  const month = new Date(Date.UTC(released.getUTCFullYear(), released.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  return rows?.at(-1)?.date.startsWith(month) ? compute(rows.map((r) => r.value)) || null : null;
}

export const parseCsv = (text) => text.trim().split("\n").slice(1)
  .map((line) => line.split(",")).filter(([, value]) => value && Number.isFinite(Number(value)))
  .map(([date, value]) => ({ date, value: Number(value) }));
