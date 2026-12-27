export const IORB_URL = "https://www.federalreserve.gov/datadownload/Output.aspx?rel=PRATES&series=c27939ee810cb2e929a920a6bd77d9f6&lastobs=20&from=&to=&filetype=csv&label=include&layout=seriescolumn&type=package";
export const TPEX_DAY_TRADING_URL = "https://www.tpex.org.tw/openapi/v1/tpex_intraday_trading_statistics";

const middle = (row) => (row?.spot_buy > 0 && row.spot_sell > 0 ? (row.spot_buy + row.spot_sell) / 2 : null);

/** 日圓報價只有四位小數，所以結果只取一位。 */
export function usdJpy(usdRows, jpyRows) {
  const jpyOn = new Map((jpyRows ?? []).map((r) => [r.date, middle(r)]));
  return (usdRows ?? [])
    .filter((r) => middle(r) && jpyOn.get(r.date))
    .map((r) => ({ date: r.date, close: Number((middle(r) / jpyOn.get(r.date)).toFixed(1)) }));
}

/** IORB 的欄位代號是 RESBM_N.D。 */
export function parseIorb(text) {
  const rows = text.trim().split(/\r?\n/).map((line) => line.replaceAll('"', "").split(","));
  const header = rows.findIndex((r) => r[0] === "Time Period"), column = rows[header]?.indexOf("RESBM_N.D") ?? -1;
  if (column < 0) throw new Error("格式不符");
  return rows.slice(header + 1).filter((r) => r[column]).map((r) => ({ date: r[0], value: Number(r[column]) }));
}

export function parseTpexDayTrading(text, date) {
  const rows = JSON.parse(text);
  if (!Array.isArray(rows)) throw new Error("格式不符");
  const row = rows.find((r) => r.Date === `${date.slice(0, 4) - 1911}${date.slice(5, 7)}${date.slice(8)}`);
  if (!row) return null;
  const value = (parseFloat(row.DayTradingValueOfBuyOfTheMarket) + parseFloat(row.DayTradingValueOfSellsOfTheMarket)) / 2;
  if (!Number.isFinite(value)) throw new Error("格式不符");
  return Number(value.toFixed(1));
}
