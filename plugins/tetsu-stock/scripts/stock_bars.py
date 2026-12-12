"""Fetch a stock's daily bars and its benchmark as the JSON input of diagnose.py."""

import argparse
from datetime import date, datetime
import json
import sys

import market_sources as source

MONTHS = 4   # Three months can hold fewer than 60 sessions around Lunar New Year.
WINDOW = 20  # diagnose.py compares returns over at most 20 sessions.
BENCHMARK = {"TWSE": "TAIEX", "TPEx": "TPEx"}
SOURCES = {
    "TWSE": ["證交所 個股日成交資訊 https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY",
             "證交所 每日市場成交資訊（加權指數） https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK"],
    "TPEx": ["櫃買中心 個股日成交資訊 https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock",
             "櫃買中心 櫃買指數月查詢 https://www.tpex.org.tw/www/zh-tw/indexInfo/inx"],
}


class FetchError(Exception):
    pass


def months_for(day):
    return [d.replace(day=1) for d in source.recent_months(day, MONTHS)]


def read(urls):
    raw = source.read_all(urls)
    if any(text is None for text in raw.values()):
        raise FetchError("官方來源連線失敗，請稍後再試")
    return raw


def stock_history(symbol, market, months):
    """Return (name, bars) for one market; bars is empty when the market has no such symbol."""
    url, parser = {
        "TWSE": (source.stock_day_url, source.twse_stock_bars),
        "TPEx": (source.tpex_stock_url, source.tpex_stock_bars),
    }[market]
    name, bars = "", {}
    for text in read({str(m): url(symbol, m) for m in months}).values():
        parsed = parser(text)
        if parsed:
            name = name or parsed[0]
            bars.update(parsed[1])
    return name, bars


def benchmark_history(market, day):
    if market == "TWSE":
        history = {}
        for text in read(source.monthly_urls(day, MONTHS)).values():
            history.update({d: values[1] for d, values in source.monthly(text).items()})
        return history
    history = {}
    for text in read({str(m): source.tpex_index_url(m) for m in months_for(day)}).values():
        history.update(source.tpex_index_history(text))
    return history


def build(symbol, market, name, bars, benchmark, requested, explicit):
    """Assemble the diagnose.py input; requested is the latest date the caller allows."""
    if not bars:
        raise FetchError(f"{symbol} 在指定期間沒有日線資料")
    if explicit:
        if requested not in bars:
            raise FetchError(f"{symbol} 在 {requested} 沒有收盤紀錄（休市、停牌或尚未公布）")
        as_of = requested
    else:
        # Use the latest session that both the stock and the benchmark have published.
        latest_benchmark = max((d for d in benchmark if d <= requested), default=None)
        candidates = [d for d in bars if latest_benchmark and d <= latest_benchmark]
        if not candidates:
            raise FetchError("基準指數尚未公布可對照的交易日")
        as_of = max(candidates)
    days = sorted(d for d in bars if d <= as_of)
    ex_dates = [d for d in days if bars[d][2]]
    recent = days[-WINDOW:]
    rows = []
    for d in days:
        close, volume, _ = bars[d]
        row = {"date": d.isoformat(), "close": close}
        if volume is not None:
            row["volume"] = volume
        rows.append(row)
    return {
        "symbol": symbol,
        "name": name,
        "market": market,
        "benchmark": BENCHMARK[market],
        "as_of": as_of.isoformat(),
        "price_basis": "未還原收盤價",
        "comparable_returns": not any(d in recent for d in ex_dates),
        "ex_rights_dates": [d.isoformat() for d in ex_dates],
        "volume_unit": "股",
        "sources": SOURCES[market],
        "bars": rows,
        "benchmark_bars": [{"date": d.isoformat(), "close": benchmark[d]} for d in sorted(benchmark) if d <= as_of],
    }


def fetch(symbol, market=None, day=None, today=None):
    today = today or datetime.now(source.TAIPEI).date()
    requested = day or today
    if requested > today:
        raise FetchError("日期不可晚於今天")
    months = months_for(requested)
    for candidate in ([market] if market else ["TWSE", "TPEx"]):
        name, bars = stock_history(symbol, candidate, months)
        if bars:
            return build(symbol, candidate, name, bars, benchmark_history(candidate, requested), requested, day is not None)
    raise FetchError(f"上市與上櫃都查無 {symbol} 近 {MONTHS} 個月的日線")


def main():
    parser = argparse.ArgumentParser(description="取得個股與基準指數日線，輸出 diagnose.py 的行情 JSON")
    parser.add_argument("symbol", help="股票代號，例如 2330")
    parser.add_argument("--date", type=date.fromisoformat, help="分析截止日 YYYY-MM-DD，預設為最新交易日")
    parser.add_argument("--market", choices=("TWSE", "TPEx"), help="不指定時先查上市，再查上櫃")
    args = parser.parse_args()
    symbol = args.symbol.strip().upper()
    if not symbol.isascii() or not symbol.isalnum() or len(symbol) > 8:
        parser.error("股票代號格式不符")
    print(json.dumps(fetch(symbol, args.market, args.date), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (FetchError, ValueError, KeyError, IndexError, OSError) as error:
        sys.exit(f"個股日線取得失敗：{error}")
