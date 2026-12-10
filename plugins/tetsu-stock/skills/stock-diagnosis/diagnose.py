"""Apply the course's stock rules to a dated and sourced snapshot."""

import json
import math
import sys
from datetime import date
from pathlib import Path
from statistics import mean


def series(rows, cutoff):
    result = {}
    for row in rows:
        day = date.fromisoformat(row["date"])
        if day > cutoff:
            continue
        close = float(row["close"])
        raw_volume = row.get("volume")
        volume = None if raw_volume is None else float(raw_volume)
        if day in result or not math.isfinite(close) or close <= 0:
            raise ValueError("重複行情日期或無效收盤價")
        if volume is not None and (not math.isfinite(volume) or volume < 0):
            raise ValueError("成交量須為有限非負數")
        result[day] = (close, volume)
    return result


def r(value):
    return None if value is None else round(value, 4)


def diagnose(data):
    cutoff = date.fromisoformat(data["as_of"])
    market = data["market"]
    basis = data["price_basis"]
    sources = data["sources"]
    if not basis or not isinstance(sources, list) or not sources:
        raise ValueError("請提供價格口徑與來源")
    benchmark_name = {"TWSE": "TAIEX", "TPEx": "TPEx"}.get(market)
    if not benchmark_name or data["benchmark"] != benchmark_name:
        raise ValueError("請使用對應市場的基準指數")
    stock = series(data["bars"], cutoff)
    benchmark = series(data["benchmark_bars"], cutoff)
    days = sorted(stock)
    if cutoff not in stock:
        raise ValueError("指定交易日缺少個股收盤")
    close, volume = stock[cutoff]
    sma = {n: mean(stock[day][0] for day in days[-n:]) if len(days) >= n else None for n in (20, 60)}
    trend = "資料不足"
    if sma[60] is not None:
        if close > max(sma.values()):
            trend = "站上雙均線"
        elif close < min(sma.values()):
            trend = "低於雙均線"
        else:
            trend = "介於雙均線之間或貼近均線"
    prior = [stock[day][1] for day in days[-21:-1]]
    volume_ratio = None
    if volume is not None and len(prior) == 20 and all(v is not None for v in prior):
        average = mean(prior)
        if average > 0:
            volume_ratio = volume / average
    relative = {}
    comparable = data.get("comparable_returns", True)
    for n in (5, 20):
        change = None
        if comparable and len(days) > n and cutoff in benchmark:
            start = days[-n-1]
            if start in benchmark:
                change = 100 * (close / stock[start][0] - benchmark[cutoff][0] / benchmark[start][0])
        relative[str(n)] = r(change)
    version_file = Path(__file__).resolve().parents[2] / ".claude-plugin" / "plugin.json"
    version = json.loads(version_file.read_text(encoding="utf-8"))["version"]
    return {
        "symbol": data["symbol"], "market": market, "as_of": cutoff.isoformat(),
        "price_basis": basis, "sources": sources, "rules_version": version,
        "benchmark": benchmark_name, "close": r(close), "sma_20": r(sma[20]),
        "sma_60": r(sma[60]), "trend": trend, "relative_pp": relative,
        "volume_ratio_20": r(volume_ratio),
    }


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("使用方式：python3 diagnose.py 行情.json")
    try:
        payload = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
        print(json.dumps(diagnose(payload), ensure_ascii=False, indent=2))
    except (ValueError, KeyError, TypeError, OSError) as error:
        sys.exit(f"行情輸入錯誤：{error}")
