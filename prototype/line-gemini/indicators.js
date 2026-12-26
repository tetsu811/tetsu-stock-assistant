// 純計算：輸入日線與籌碼，輸出指標與判讀。規則依健診規格 v0.3（PR #24）。
const PERIODS = [5, 20, 60];
const round = (n, digits = 2) => Number(n.toFixed(digits));
const sum = (values) => values.reduce((a, b) => a + b, 0);
const average = (values) => sum(values) / values.length;
const percent = (now, before) => round((now / before - 1) * 100);

/** 漲跌和前一天收盤對不起來的日子，代表有除權息、減資或分割。 */
export function hasPriceEvent(bars) {
  return eventIndexes(traded(bars)).length > 0;
}

// 沒有成交的日子，來源會把價格填 0。
const traded = (bars) => bars.filter((b) => b.close > 0);
const eventIndexes = (bars) =>
  bars.flatMap((b, i) => (i && Math.abs(b.close - b.spread - bars[i - 1].close) > 0.015 ? [i] : []));

/** 往回還原除權息，最新股價不變；有查不到原因的價格調整時回傳 null。 */
export function adjustBars(rawBars, dividends) {
  const bars = traded(rawBars);
  const explained = eventIndexes(bars).every((i) => dividends.some((d) => d.date > bars[i - 1].date && d.date <= bars[i].date));
  if (!explained) return null;
  return bars.map((bar) => {
    const factor = dividends.filter((d) => d.date > bar.date).reduce((f, d) => f * (d.reference_price / d.before_price), 1);
    return { ...bar, close: bar.close * factor, high: bar.high * factor, low: bar.low * factor };
  });
}

export function buildTechnical(bars) {
  if (bars.length < 65) return null;
  const closes = bars.map((b) => b.close);
  const ma = (days, ago = 0) => average(closes.slice(closes.length - ago - days, closes.length - ago));
  const close = closes.at(-1);
  const [ma20, ma60, ma20Before, ma60Before] = [ma(20), ma(60), ma(20, 5), ma(60, 5)];
  const kd = calcKd(bars);
  const [previous, today] = kd.slice(-2);
  const trend = findTrend(close, ma20, ma60, ma20 - ma20Before, ma60 - ma60Before);
  const reading = technicalReading(trend, findCross(previous, today));
  const zone = today.k >= 80 && today.d >= 80 ? "，KD 在高檔" : today.k <= 20 && today.d <= 20 ? "，KD 在低檔" : "";
  return {
    ma20: round(ma20), ma60: round(ma60),
    ma20_direction: slope(ma20 - ma20Before), ma60_direction: slope(ma60 - ma60Before),
    k: round(today.k, 1), d: round(today.d, 1), k_previous: round(previous.k, 1), d_previous: round(previous.d, 1),
    reading: zone ? `${reading}${zone}，不代表即將反轉` : reading,
  };
}

// 浮點誤差不算方向。
const slope = (change) => (Math.abs(change) < 1e-9 ? "持平" : change > 0 ? "向上" : "向下");

function calcKd(bars) {
  let k = 50, d = 50;
  return bars.slice(8).map((bar, i) => {
    const window = bars.slice(i, i + 9);
    const high = Math.max(...window.map((b) => b.high)), low = Math.min(...window.map((b) => b.low));
    const valid = high > low;
    if (valid) {
      k = (2 * k + (100 * (bar.close - low)) / (high - low)) / 3;
      d = (2 * d + k) / 3;
    }
    return { k, d, valid };
  });
}

function findCross(previous, today) {
  if (!previous.valid || !today.valid) return "unknown";
  if (previous.k <= previous.d && today.k > today.d) return "golden";
  if (previous.k >= previous.d && today.k < today.d) return "death";
  return "none";
}

function findTrend(close, ma20, ma60, change20, change60) {
  if (close > ma20 && ma20 > ma60 && change20 > 0 && change60 > 0) return "up";
  if (close < ma20 && ma20 < ma60 && change20 < 0 && change60 < 0) return "down";
  if (ma20 > close && close > ma60 && change60 > 0) return "pullback";
  if (ma20 < close && close < ma60 && change60 < 0) return "rebound";
  return "mixed";
}

const TREND_TEXT = {
  up: "中期趨勢向上",
  down: "中期趨勢向下",
  pullback: "收盤低於月線，仍在上升的季線之上",
  rebound: "收盤高於月線，仍低於下滑的季線",
  mixed: "均線沒有一致排列",
};
const CROSS_TEXT = { golden: "KD 黃金交叉", death: "KD 死亡交叉", none: "KD 沒有交叉", unknown: "KD 無法判讀" };
const COMBINED = {
  "up golden": "上升趨勢中，短期動能增強",
  "up death": "中期趨勢仍向上，短期動能降溫",
  "pullback golden": "回檔後短期動能改善",
  "down golden": "出現短期反彈，中期趨勢尚未翻轉",
  "down death": "中短期走勢同步偏弱",
};
export const technicalReading = (trend, cross) => COMBINED[`${trend} ${cross}`] ?? `${TREND_TEXT[trend]}，${CROSS_TEXT[cross]}`;

/**
 * 近 5 個交易日的籌碼。法人與融資比股價晚公布，所以用三者都有的最近一天，最多落後 3 個交易日。
 * flows：每日外資、投信淨買賣股數；margins：每日融資餘額（張），不能融資的股票是空陣列。
 */
export function buildChips(bars, flows, margins) {
  const flowOn = new Map(flows.map((f) => [f.date, f]));
  const marginOn = new Map(margins.map((m) => [m.date, m.balance]));
  const hasMargin = margins.length > 0;
  let end = bars.length - 1;
  while (end >= bars.length - 4 && !(flowOn.has(bars[end]?.date) && (!hasMargin || marginOn.has(bars[end].date)))) end -= 1;
  if (end < bars.length - 4 || end < 5) return null;

  const week = bars.slice(end - 4, end + 1), before = bars[end - 5];
  if (!week.every((b) => flowOn.has(b.date)) || (hasMargin && !marginOn.has(before.date))) return null;
  const foreign = sum(week.map((b) => flowOn.get(b.date).foreign));
  const trust = sum(week.map((b) => flowOn.get(b.date).trust));
  const volume = sum(week.map((b) => b.volume));
  const [balance, balanceBefore] = hasMargin ? [marginOn.get(bars[end].date), marginOn.get(before.date)] : [null, null];
  const marginChange = hasMargin ? balance - balanceBefore : null;
  const priceChange = bars[end].close - before.close;
  return {
    as_of: bars[end].date,
    price_change_5d_percent: percent(bars[end].close, before.close),
    foreign_net_5d_lots: Math.round(foreign / 1000),
    trust_net_5d_lots: Math.round(trust / 1000),
    foreign_strength_5d_percent: round((foreign / volume) * 100),
    trust_strength_5d_percent: round((trust / volume) * 100),
    margin_balance_lots: balance,
    margin_change_5d_lots: marginChange,
    margin_change_5d_percent: balanceBefore ? percent(balance, balanceBefore) : null,
    reading: chipsReading(priceChange, foreign, trust, marginChange),
  };
}

// 只有需求列出的組合才下判讀，其餘列事實。「股價盤整」還沒有定義幅度，所以沒有納入。
function chipsReading(price, foreign, trust, marginChange) {
  if (foreign * trust < 0) return "外資與投信方向不同";
  const net = foreign + trust;
  if (net === 0) return "法人沒有買賣超";
  const side = net > 0 ? "買超" : "賣超";
  if (marginChange === null) return foreign && trust ? `外資與投信同步${side}` : `法人${side}`;
  const combined = {
    "1 1 -1": "法人買盤支持上漲",
    "1 -1 1": "股價與法人方向背離",
    "-1 1 -1": "下跌過程出現法人承接",
    "-1 -1 1": "法人賣壓與槓桿風險並存",
  }[[price, net, marginChange].map(Math.sign).join(" ")];
  return combined ?? `法人${side}，融資${marginChange > 0 ? "增加" : marginChange < 0 ? "減少" : "持平"}`;
}

/** 5、20、60 日漲跌幅與同業中位數；起訖日和目標股相同，可比同業少於三家時回傳 null。 */
export function comparePeers(bars, peerBars) {
  if (bars.length < 61) return null;
  const dates = [0, ...PERIODS].map((days) => bars.at(-1 - days).date);
  const returnsOf = (series) => {
    const closes = dates.map((date) => series.find((b) => b.date === date)?.close);
    return closes.every(Boolean) ? closes.slice(1).map((before) => percent(closes[0], before)) : null;
  };
  const peers = Object.entries(peerBars).map(([name, series]) => [name, series && returnsOf(series)]).filter(([, returns]) => returns);
  if (peers.length < 3) return null;
  const byPeriod = (values) => Object.fromEntries(PERIODS.map((p, i) => [p, values[i]]));
  return {
    as_of: dates[0],
    returns: byPeriod(returnsOf(bars)),
    peers: peers.map(([name, returns]) => ({ name, returns: byPeriod(returns) })),
    median: byPeriod(PERIODS.map((_, i) => median(peers.map(([, returns]) => returns[i])))),
  };
}

function median(values) {
  const sorted = values.toSorted((a, b) => a - b), middle = sorted.length / 2;
  return sorted.length % 2 ? sorted[Math.floor(middle)] : round((sorted[middle - 1] + sorted[middle]) / 2);
}
