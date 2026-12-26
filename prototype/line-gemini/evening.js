// 大盤晚報：數字、溫度計與判斷由程式產生，AI 只把已算好的事實改寫成總結。
import { loadEvents, parseCsv } from "./events.js";
import { num, signed } from "./format.js";
import { askGemini, describeError } from "./gemini.js";
import { FORBIDDEN, hasWrongDirection, numbersIn } from "./report.js";

const TETSU = "https://raw.githubusercontent.com/tetsu811/cb-dashboard/HEAD";
const round = (n, digits = 2) => Number(n.toFixed(digits));
const yi = (amount) => round(amount / 1e8);
const sum = (values) => values.reduce((a, b) => a + b, 0);
const mmdd = (date) => date.slice(5).replace("-", "/");
const isoDate = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 10);
const taipei = (ms) => new Date(ms + 8 * 3_600_000).toISOString();
const count = (text) => Number(text.replaceAll(",", "").replace(/\(.*/, ""));

/**
 * 最近一個交易日的晚報；指數或法人沒齊時回傳 null。
 * missing 列出當天還沒更新的項目，由排程決定要等還是照送。
 */
export async function buildEvening(market, apiKey, now) {
  const failed = [];
  const get = async (name, url, parse) => {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return parse(await response.text());
    } catch (error) {
      failed.push(`${name} ${error.name === "Error" ? error.message : error.name}`);
      return null;
    }
  };

  const taiex = await market.rows("TaiwanStockPrice", "TAIEX", 45);
  const today = taiex?.at(-1);
  if (!(today?.close > 0)) return null;
  const date = today.date, compact = date.replaceAll("-", "");
  const previousDay = taiex.at(-2)?.date ?? date;
  const json = (name, url) => get(name, url, JSON.parse);
  const [tpex, flows, txDaily, txOi, miniOi, usd, vix, breadth, tetsu, counts, twseDay, tpexDay, pcr, jpy, dxy, sofr, iorb, rrp, events] = await Promise.all([
    market.rows("TaiwanStockPrice", "TPEx", 10),
    market.rows("TaiwanStockTotalInstitutionalInvestors", null, 10),
    market.rows("TaiwanFuturesDaily", "TX", 5),
    market.rows("TaiwanFuturesInstitutionalInvestors", "TX", 12),
    market.rows("TaiwanFuturesInstitutionalInvestors", "MTX", 5),
    market.rows("TaiwanExchangeRate", "USD", 20),
    market.rows("USStockPrice", "^VIX", 15),
    json("breadth", `${TETSU}/market_breadth_ma_latest.json`),
    json("cnn", `${TETSU}/tw_market_latest.json`),
    json("counts", `https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=${compact}&type=MS&response=json`),
    json("twse_daytrade", `https://www.twse.com.tw/rwd/zh/dayTrading/TWTB4U?date=${compact}&selectType=All&response=json`),
    json("tpex_daytrade", `https://www.tpex.org.tw/www/zh-tw/intraday/stat?date=${date.replaceAll("-", "/")}&type=Daily&response=json`),
    json("pcr", "https://openapi.taifex.com.tw/v1/PutCallRatio"),
    json("jpy", "https://query1.finance.yahoo.com/v8/finance/chart/JPY=X?range=5d&interval=1d"),
    json("dxy", "https://query1.finance.yahoo.com/v8/finance/chart/DX-Y.NYB?range=5d&interval=1d"),
    json("sofr", "https://markets.newyorkfed.org/api/rates/secured/sofr/last/2.json"),
    get("iorb", `https://fred.stlouisfed.org/graph/fredgraph.csv?id=IORB&cosd=${taipei(now - 20 * 86_400_000).slice(0, 10)}`, parseCsv),
    json("rrp", `https://markets.newyorkfed.org/api/rp/reverserepo/propositions/search.json?startDate=${taipei(now - 12 * 86_400_000).slice(0, 10)}`),
    loadEvents(get, Date.parse(`${previousDay}T13:30:00Z`), now),
  ]);

  const otc = tpex?.at(-1);
  const net = (...names) => sum((flows ?? []).filter((r) => r.date === date && names.includes(r.name)).map((r) => r.buy - r.sell));
  if (otc?.date !== date || !flows?.some((r) => r.date === date)) return null;

  const f = {
    date, today, otc,
    prior: taiex.slice(-21, -1).map((r) => r.Trading_money),
    foreign: net("Foreign_Investor", "Foreign_Dealer_Self"),
    trust: net("Investment_Trust"),
    dealer: net("Dealer_self", "Dealer_Hedging"),
    // 近月日盤：只看單一月份合約，取成交量最大的。
    futures: (txDaily ?? []).filter((r) => r.date === date && r.trading_session === "position" && /^\d{6}$/.test(r.contract_date)).sort((a, b) => b.volume - a.volume)[0],
    short: foreignPosition(txOi, date),
    breadth: breadth?.series?.at(-1)?.date === date ? breadth.series.at(-1).markets : null,
    counts: readCounts(counts),
    dayTrading: { 上市: readDayTrading(twseDay, compact), 上櫃: readDayTrading(tpexDay, compact) },
    pcr: Array.isArray(pcr) ? pcr.find((r) => r.Date === compact)?.["PutCallOIRatio%"] : null,
    usd: lastTwo(usd, (r) => r.spot_sell),
    vix: lastTwo(vix, (r) => r.Close),
    jpy: lastTwo(yahooRows(jpy), (r) => r.close),
    dxy: lastTwo(yahooRows(dxy), (r) => r.close),
    spread: readSpread(sofr, iorb),
    events,
  };
  const operations = (rrp?.repo?.operations ?? []).filter((o) => o.totalAmtAccepted !== undefined);
  f.thermometer = thermometer({
    cnn: tetsu?.fear_greed?.score,
    vix: f.vix?.value,
    foreign: f.foreign,
    mini: institutionBias(miniOi, date),
    up: f.counts?.up,
    down: f.counts?.down,
    rrpChange: operations.length >= 2 ? (operations[0].totalAmtAccepted - operations[1].totalAmtAccepted) / 1e9 : undefined,
  });

  const missing = Object.entries({ 台指期: f.futures, 外資期貨部位: f.short, 廣度: f.breadth, 漲跌家數: f.counts, 上市當沖: f.dayTrading.上市, 上櫃當沖: f.dayTrading.上櫃, "Put/Call": f.pcr })
    .filter(([, value]) => value == null).map(([name]) => name);
  return { date, missing, failed, summarize: () => summarize(f, apiKey), format: (summary) => format(f, summary) };
}

const lastTwo = (rows, pick) => (rows?.length >= 2 ? { value: pick(rows.at(-1)), change: round(pick(rows.at(-1)) - pick(rows.at(-2)), 4), date: rows.at(-1).date } : null);

function yahooRows(data) {
  const result = data?.chart?.result?.[0], close = result?.indicators?.quote?.[0]?.close ?? [];
  return close.map((value, i) => ({ date: isoDate(result.timestamp[i]), close: value && round(value) })).filter((r) => r.close);
}

function foreignPosition(rows, date) {
  const nets = (rows ?? []).filter((r) => r.institutional_investors === "外資")
    .map((r) => ({ date: r.date, net: r.long_open_interest_balance_volume - r.short_open_interest_balance_volume }));
  return nets.length >= 2 && nets.at(-1).date === date ? { net: nets.at(-1).net, change: nets.at(-1).net - nets.at(-2).net } : null;
}

function readCounts(data) {
  const rows = data?.tables?.find((t) => t.title === "漲跌證券數合計")?.data;
  return rows?.length >= 3 ? { up: count(rows[0][2]), down: count(rows[1][2]), flat: count(rows[2][2]) } : null;
}

// 買進與賣出占比的平均，和 Tetsu 當沖熱度頁同口徑。
function readDayTrading(data, compact) {
  const row = data?.date === compact && data.tables?.[0]?.data?.[0];
  return row ? round((parseFloat(row[3]) + parseFloat(row[5])) / 2, 1) : null;
}

function readSpread(sofr, iorb) {
  const rate = sofr?.refRates?.[0], floor = iorb?.findLast((r) => r.date <= rate?.effectiveDate);
  return floor ? { points: Math.round((rate.percentRate - floor.value) * 100), date: rate.effectiveDate } : null;
}

// ponytail: 照 Tetsu 現行算法，用的是法人而非散戶的小台多空比，方向待 Tetsu 確認。
function institutionBias(rows, date) {
  const today = (rows ?? []).filter((r) => r.date === date);
  const long = sum(today.map((r) => r.long_open_interest_balance_volume)), short = sum(today.map((r) => r.short_open_interest_balance_volume));
  return long + short > 0 ? round(((long - short) / (long + short)) * 100) : undefined;
}

/** Tetsu 每日戰略儀表板的公式。Put/Call 目前在他的頁面沒有計入，方向也待確認，所以不放。 */
export function thermometer({ cnn, vix, foreign, mini, up, down, rrpChange }) {
  const parts = [
    [cnn, 20],
    [((35 - vix) / 23) * 100, 15],
    [(foreign / 3e10 + 1) * 50, 20],
    [(mini + 100) / 2, 15],
    [(up / (up + down)) * 100, 10],
    [(-rrpChange / 50 + 1) * 50, 10],
  ].filter(([score]) => Number.isFinite(score));
  if (!parts.length) return null;
  const clamp = (score) => Math.max(0, Math.min(100, score));
  const score = round(sum(parts.map(([s, weight]) => clamp(s) * weight)) / sum(parts.map(([, weight]) => weight)), 1);
  const label = score >= 80 ? "極度樂觀" : score >= 60 ? "偏多樂觀" : score >= 40 ? "中性觀望" : score >= 20 ? "偏空謹慎" : "極度恐懼";
  return { score, label, used: parts.length };
}

const percent = ({ close, spread }) => round((spread / (close - spread)) * 100);

function direction(taiex, tpex) {
  if (taiex > 0 && tpex > 0) return "加權與櫃買同漲";
  if (taiex < 0 && tpex < 0) return "加權與櫃買同跌";
  const word = (n) => (n > 0 ? "上漲" : n < 0 ? "下跌" : "持平");
  return `加權${word(taiex)}、櫃買${word(tpex)}`;
}

const position = ({ net }) => (net < 0 ? "淨空單" : "淨多單");
function positionChange({ net, change }) {
  if (change === 0) return "持平";
  return `${change < 0 === net < 0 ? "增加" : "減少"} ${num(Math.abs(change))} 口`;
}

/** 已算好的判斷，一句一件事。總結只能用這些內容。 */
function facts(f) {
  const lines = [`${direction(f.today.spread, f.otc.spread)}，加權指數漲跌幅 ${signed(percent(f.today))}%`];
  if (f.counts) {
    const { up, down } = f.counts, more = up > down ? "上漲家數較多" : up < down ? "下跌家數較多" : "漲跌家數相同";
    const split = (f.today.spread > 0 && up < down) || (f.today.spread < 0 && up > down);
    lines.push(`上市${more}${split ? "，和指數方向不同" : ""}`);
  }
  if (f.breadth) {
    const { ma60_above: above, ma60_denominator: all } = f.breadth.上市;
    lines.push(`上市站上 60 日均線的股票${above * 2 > all ? "過半" : "不到一半"}`);
  }
  if (f.short) {
    const bearish = f.short.change < 0, moved = `外資台指期${position(f.short)}${positionChange(f.short)}`;
    if (f.short.change === 0 || !f.usd?.change) lines.push(moved);
    else {
      const weaker = f.usd.change > 0, word = weaker ? "走貶" : "走升";
      lines.push(bearish === weaker ? `${moved}，台幣也${word}，兩者同步${bearish ? "偏保守" : "偏樂觀"}` : `${moved}，但台幣${word}，兩者沒有同步`);
      if (f.dxy?.change) lines.push(`美元指數${f.dxy.change > 0 ? "走強" : "走弱"}，${f.dxy.change > 0 === weaker ? "和台幣" + word + "相符" : "但台幣" + word}`);
    }
  }
  for (const e of f.events?.released ?? []) if (e.actual) lines.push(`美國${e.name}公布 ${e.actual}${e.forecast ? `，預期 ${e.forecast}` : ""}`);
  if (f.events?.upcoming.length) lines.push(`接下來要注意美國${[...new Set(f.events.upcoming.map((e) => e.name))].join("、")}`);
  return lines;
}

const INSTRUCTION = `你把台股大盤的事實清單改寫成新手看得懂的總結，使用繁體中文與台灣用語。
只根據輸入的 facts，寫三到五句、150 字以內，連成一段。
保留每句事實的方向與結論，尤其是外資期貨部位和台幣有沒有同步。
數字照抄，不計算、不補資料。「上市」的事實不要擴大成整個市場或上市櫃。有美國數據時寫出公布值與預期值，但不說它造成台股漲跌。
只描述現象，不推測原因、不預測走勢，不給買賣建議，不用 Markdown。`;
const SCHEMA = { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] };
const CAUSAL = /導致|造成|帶動|因此|所以|受.{0,12}影響|由於|因為|拖累|激勵/;

async function summarize(f, apiKey) {
  const lines = facts(f), fallback = `${lines.join("。")}。`, started = Date.now();
  try {
    const { json, ...result } = await askGemini({ instruction: INSTRUCTION, input: JSON.stringify({ facts: lines }), schema: SCHEMA, timeoutMs: 8_000 }, apiKey);
    const problem = findProblem(json.summary, lines);
    return { text: problem ? fallback : json.summary, log: { ai: problem ?? "ok", gemini_ms: Date.now() - started, ...result } };
  } catch (error) {
    return { text: fallback, log: { ai: describeError(error), gemini_ms: Date.now() - started } };
  }
}

function findProblem(summary, lines) {
  if (typeof summary !== "string" || !summary.trim()) return "格式不符";
  if (summary.length > 400) return "太長";
  if (FORBIDDEN.test(summary)) return "含禁用詞";
  if (CAUSAL.test(summary)) return "推論原因";
  if (hasWrongDirection(summary)) return "升降方向寫反";
  const source = lines.join("。"), allowed = new Set(numbersIn(source));
  const unknown = numbersIn(summary).filter((n) => !allowed.has(n));
  if (unknown.length) return `數字不在資料中：${unknown.join("、")}`;
  // 最重要的對照不能被寫反。
  const denied = /[沒未不](?:有|曾|是|太)?(?:同步|一致)/.test(summary);
  if ((source.includes("沒有同步") && !denied) || (source.includes("兩者同步") && denied)) return "同步關係寫錯";
  return null;
}

function format(f, summary) {
  const late = "尚未更新", none = "未取得";
  const quote = (row) => `${num(row.close)}（${signed(percent(row))}%）`;
  const ratio = f.prior.length === 20 ? `，前 20 日均值的 ${(f.today.Trading_money / (sum(f.prior) / 20)).toFixed(2)} 倍` : "";
  const basis = f.futures && round(f.futures.close - f.today.close);
  const moved = (label, s) => (s ? `${label} ${num(s.value)}，日變 ${signed(s.change)}（${mmdd(s.date)}）` : `${label}：${none}`);
  const above = (name) => {
    const b = f.breadth[name], one = (n) => `${b[`ma${n}_above`]}/${b[`ma${n}_denominator`]}（${round(b[`ma${n}_pct`], 1)}%）`;
    return `${name} 20MA ${one(20)}、60MA ${one(60)}`;
  };
  const day = (value) => (value === null ? late : `${value}%`);
  return [
    `【大盤晚報｜${f.date}】`,
    "",
    "【今日總結】",
    summary,
    "",
    "【指數與台指期】",
    `加權 ${quote(f.today)}`,
    `櫃買 ${quote(f.otc)}`,
    `上市成交金額 ${num(yi(f.today.Trading_money))} 億${ratio}`,
    f.futures ? `台指期 ${num(f.futures.close)}，${basis === 0 ? "與現貨同價" : `${basis > 0 ? "正" : "逆"}價差 ${num(Math.abs(basis))} 點`}` : `台指期：${late}`,
    "",
    "【戰略溫度計】",
    f.thermometer ? `${f.thermometer.score} 分，${f.thermometer.label}（0 恐懼～100 樂觀，用 ${f.thermometer.used} 項指標）` : none,
    "",
    "【法人】上市買賣超",
    `外資 ${signed(yi(f.foreign))} 億`,
    `投信 ${signed(yi(f.trust))} 億`,
    `自營商 ${signed(yi(f.dealer))} 億`,
    f.short ? `外資台指期${position(f.short)} ${num(Math.abs(f.short.net))} 口，${positionChange(f.short)}` : `外資台指期部位：${late}`,
    "",
    "【市場廣度】",
    f.counts ? `上市 上漲 ${f.counts.up}／下跌 ${f.counts.down}／持平 ${f.counts.flat}` : `上市漲跌家數：${late}`,
    ...(f.breadth ? ["站上均線家數", above("上市"), above("上櫃")] : [`站上均線家數：${late}`]),
    `當沖比率 上市 ${day(f.dayTrading.上市)}、上櫃 ${day(f.dayTrading.上櫃)}`,
    "",
    "【期權與恐慌指標】",
    f.pcr ? `Put/Call 未平倉比 ${f.pcr}%` : `Put/Call 未平倉比：${late}`,
    moved("美股 VIX", f.vix),
    "",
    "【外匯與美元資金】",
    moved("美元/台幣（銀行即期賣出）", f.usd),
    moved("美元/日圓", f.jpy),
    moved("美元指數", f.dxy),
    f.spread ? `SOFR − IORB ${signed(f.spread.points)} 個基點（${mmdd(f.spread.date)}）` : `SOFR − IORB：${none}`,
    "",
    "【美國重要數據】",
    ...eventLines(f.events),
    "",
    "來源：FinMind、證交所、櫃買、期交所、Tetsu 市場廣度、Yahoo、紐約聯準銀行、FRED、Forex Factory。各項日期不同，請看括號。僅供試作，不構成買賣建議。",
  ].join("\n");
}

function eventLines(events) {
  if (!events) return ["重要數據行程：未取得"];
  const extra = (e) => [e.forecast && `預期 ${e.forecast}`, e.previous && `前次 ${e.previous}`].filter(Boolean);
  const lines = [
    ...events.released.map((e) => `・${e.name}：${[e.actual ? `公布 ${e.actual}` : "公布值未取得", ...extra(e)].join("，")}`),
    ...events.upcoming.map((e) => `・接下來 ${mmdd(taipei(e.at).slice(0, 10))} ${taipei(e.at).slice(11, 16)} ${[e.name, ...extra(e)].join("，")}`),
  ];
  if (!lines.length) lines.push("沒有重要數據");
  if (events.incomplete) lines.push("（行程來源只有本週，上週末前公布的沒有列出）");
  return lines;
}
