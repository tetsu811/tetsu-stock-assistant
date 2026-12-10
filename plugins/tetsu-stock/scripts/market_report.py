"""Produce a dated Taiwan post-close report, or send it to a personal LINE."""

import argparse
import os
import sys
from datetime import date, datetime, time, timedelta
from pathlib import Path
from statistics import mean
from uuid import uuid4
from xml.etree.ElementTree import ParseError

import market_sources as source
from line_delivery import send


class NotReady(Exception):
    pass


def optional(job, *args):
    if args[0] is None:
        return None
    try:
        return job(*args)
    except (ValueError, KeyError, IndexError, TypeError, AttributeError, StopIteration, ParseError):
        return None


def version():
    import json
    path = Path(__file__).resolve().parents[1] / ".claude-plugin" / "plugin.json"
    return json.loads(path.read_text(encoding="utf-8"))["version"]


def equity_history(day):
    raw = source.read_all(source.monthly_urls(day))
    if raw["tw0"] is None:
        raise NotReady("證交所本月來源連線失敗")
    history = {}
    for text in raw.values():
        history.update(optional(source.monthly, text) or {})
    if not history:
        raise NotReady("證交所未提供可讀取的收盤紀錄")
    return history


def quote_line(label, series, decimals=2, suffix="", five=False):
    if not series:
        return f"{label}：資料未取得"
    days = sorted(series)
    current = series[days[-1]]
    delta = f"，日變 {current-series[days[-2]]:+.{decimals}f}{suffix}" if len(days) >= 2 else ""
    trend = f"，近 5 個觀測間隔 {current-series[days[-6]]:+.{decimals}f}" if five and len(days) >= 6 else ""
    return f"{label} {current:.{decimals}f}{delta}{trend}（{days[-1]:%m/%d}）"


def breadth_line(name, row):
    if not row or row[0] is None:
        return f"{name} 60MA：當日未更新"
    pct, above, population, previous = row
    difference = f"，較前日 {pct-previous:+.2f} 個百分點" if previous is not None else ""
    return f"{name}站上 60MA {pct:.2f}%（{above}/{population}）{difference}"


def count_line(name, counts):
    if counts is None:
        return f"{name}漲跌家數：資料未取得"
    up, down, flat = counts
    return f"{name} 上漲 {up}／下跌 {down}／持平 {flat}"


def news_items(candidates, since, cutoff, limit=3):
    items = {}
    for item in candidates:
        day, title, link, provider, stamp = item
        # Some agencies publish only a date. The fetch itself precedes the cutoff in a live run.
        if since <= day <= cutoff.date() and (stamp is None or stamp <= cutoff):
            key = " ".join(title.split()).casefold()
            if key and key not in items:
                items[key] = item
    keywords = ("利率", "理監事", "貨幣政策", "外匯", "匯率", "重大", "monetary", "fomc",
                "federal funds", "merger", "財報", "營收", "法說", "暫停交易", "資本支出")
    return sorted(items.values(), key=lambda x: (x[0], any(k in x[1].casefold() for k in keywords)), reverse=True)[:limit]


def news_lines(items, missing):
    result = []
    for day, title, link, provider, _ in items:
        visible = title if len(title) <= 130 else title[:127] + "…"
        result.extend([f"• {day:%m/%d}｜{provider}｜{visible}", f"  {link}"])
    if not items:
        result.append("本次來源範圍內未取得近期消息。" if missing else "本次來源範圍內沒有新的消息。")
    if missing:
        result.append("未能讀取：" + "、".join(missing))
    return result


def collect_news(raw, since, cutoff):
    result, missing = [], []
    parsers = (
        ("fed_news", "Fed", source.rss, "Fed"),
        ("cbc_news", "央行", source.cbc_news),
        ("tw_news", "證交所", source.rss, "證交所"),
    )
    for field, label, parser, *params in parsers:
        items = optional(parser, raw[field], *params)
        if items is None:
            missing.append(label)
        else:
            result.extend(items)
    return news_items(result, since, cutoff), missing


def make_report(day, history, cutoff, strict):
    sessions = sorted(d for d in history if d <= day)
    prior = [d for d in sessions if d < day]
    urls = source.market_urls(day)
    for key in ("company_tw", "company_otc"):
        del urls[key]
    urls.update({f"fund:{d}": source.query(d, "/rwd/zh/fund/BFI82U") for d in sessions[-5:]})
    raw = source.read_all(urls)
    otc = optional(source.otc_index, raw["otc_index"], day)
    vix = optional(source.vix_series, raw["vix"], day-timedelta(days=1))
    ntd = optional(source.ntd_series, raw["ntd"], day)
    yen = optional(source.yen_series, raw["yen"], day)
    breadth = optional(source.breadth, raw["breadth"], day) or {}
    today_fund = optional(source.fund, raw[f"fund:{day}"], day)
    if strict:
        required = {
            "上櫃指數": otc, "VIX": vix and (day-max(vix)).days <= 7,
            "USD/TWD": ntd and max(ntd) == day,
        }
        missing = [k for k, v in required.items() if not v]
        if missing:
            raise NotReady("、".join(missing) + " 尚未齊備")

    amount, close, diff = history[day]
    if close <= 0 or amount <= 0 or close == diff:
        raise NotReady("加權指數或成交金額異常")
    ratio = amount / mean(history[d][0] for d in prior[-20:]) if len(prior) >= 20 else None
    updown = optional(source.tw_counts, raw["counts"], day)
    otc_detail = optional(source.otc_details, raw["otc_quotes"], day)
    flow = [optional(source.fund, raw[f"fund:{d}"], d) for d in sessions[-5:]]
    news, missing_news = collect_news(raw, prior[-1] if prior else day-timedelta(days=1), cutoff)
    if otc and diff and otc[1]:
        direction = "加權與櫃買同漲" if diff > 0 and otc[1] > 0 else (
            "加權與櫃買同跌" if diff < 0 and otc[1] < 0 else "加權與櫃買漲跌分歧"
        )
    else:
        direction = "加權上漲" if diff > 0 else "加權下跌" if diff < 0 else "加權持平"
    if updown is not None:
        participation = "上市上漲家數較多" if updown[0] > updown[1] else (
            "上市下跌家數較多" if updown[0] < updown[1] else "上市漲跌家數相同"
        )
        direction += "，" + participation

    lines = [
        f"【Tetsu 台股盤後日報｜{day}】",
        direction + "。",
        f"加權 {close:,.2f}（{diff/(close-diff)*100:+.2f}%）",
        f"櫃買 {otc[0]:,.2f}（{otc[1]:+.2f}%）" if otc else "櫃買：當日資料未取得",
        f"上市成交額 {amount/1e8:,.1f} 億" + (f"，前 20 日均值的 {ratio:.2f} 倍" if ratio is not None else ""),
        f"上櫃成交額 {otc_detail[0]/1e8:,.1f} 億（櫃買日行情口徑）" if otc_detail else "上櫃成交額：資料未取得",
        "", "【廣度與資金】",
        count_line("上市股票", updown), count_line("上櫃四碼股票", otc_detail[1] if otc_detail else None),
        breadth_line("上市", breadth.get("上市")), breadth_line("上櫃", breadth.get("上櫃")),
        (f"上市外資 {today_fund[0]/1e8:+.1f} 億／投信 {today_fund[1]/1e8:+.1f} 億"
         if today_fund else "上市法人當日資料未取得"),
    ]
    if len(flow) == 5 and all(value is not None for value in flow):
        lines.append(f"近 5 交易日累計：外資 {sum(x[0] for x in flow)/1e8:+.1f} 億／投信 {sum(x[1] for x in flow)/1e8:+.1f} 億")
    else:
        lines.append("近 5 交易日法人資料未齊")
    lines += [
        "", "【VIX 與外匯】",
        quote_line("Cboe VIX", vix, suffix=" 點"),
        quote_line("USD/TWD", ntd, decimals=3, five=True),
        quote_line("USD/JPY（Fed H.10，有發布延遲）", yen),
    ]
    if ntd and len(ntd) >= 2:
        a, b = sorted(ntd)[-2:]
        direction = "走弱" if ntd[b] > ntd[a] else "走強" if ntd[b] < ntd[a] else "持平"
        lines.append(f"台幣較前一筆對美元{direction}")
    lines.extend(["", f"【重要消息｜{(prior[-1] if prior else day-timedelta(days=1)):%m/%d} 起】"])
    lines.extend(news_lines(news, missing_news))
    lines.extend(["", "行情：TWSE、TPEx、Tetsu 市場廣度、Cboe、央行、Fed H.10", f"規則版本 {version()}"])
    return "\n".join(lines)


def stock_news(symbol, cutoff):
    urls = source.market_urls(cutoff.date())
    raw = source.read_all({k: urls[k] for k in ("company_tw", "company_otc")})
    results, missing = [], []
    for key, label in (("company_tw", "上市重訊"), ("company_otc", "上櫃重訊")):
        events = optional(source.announcements, raw[key], symbol)
        if events is None:
            missing.append(label)
        else:
            results.extend(events)
    found = news_items(results, cutoff.date()-timedelta(days=2), cutoff)
    return "\n".join([f"【{symbol} 近期公司公告｜截至 {cutoff:%Y-%m-%d %H:%M}】", *news_lines(found, missing)])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("preview", "send", "test", "stock-news"))
    parser.add_argument("--date", type=date.fromisoformat, help="只可用於歷史預覽")
    parser.add_argument("--symbol", help="stock-news 要查的股票代號")
    args = parser.parse_args()
    current = datetime.now(source.TAIPEI)
    today = current.date()
    if args.date and (args.mode != "preview" or args.date > today):
        parser.error("--date 僅供不晚於今天的預覽")
    if args.mode == "test":
        key = os.environ.get("REPORT_RUN_ID") or str(uuid4())
        print(send("【Tetsu 台股助理】這是 LINE 設定的測試訊息。", f"test/{key}"))
        return 0
    if args.mode == "stock-news":
        if not args.symbol or not args.symbol.isascii() or not args.symbol.isalnum() or len(args.symbol) > 8:
            parser.error("--symbol 須為股票代號")
        print(stock_news(args.symbol.upper(), current))
        return 0
    if args.mode == "send" and (today.weekday() >= 5 or current.time() < time(18)):
        print("未到台北盤後發送時段，本次略過")
        return 0
    selected = args.date or today
    history = equity_history(selected)
    if args.mode == "preview" and not args.date:
        maximum = today if current.time() >= time(18) else today - timedelta(days=1)
        past = [d for d in history if d <= maximum]
        if not past:
            raise NotReady("尚無可預覽的最近交易日")
        selected = max(past)
    if selected not in history:
        if args.mode == "preview":
            raise NotReady(f"{selected} 沒有確認的盤後資料")
        print(f"{selected} 沒有確認的收盤紀錄（休市或未發布），本次不發送")
        return 0
    cutoff = min(current, datetime.combine(selected, time(23, 59, 59), source.TAIPEI))
    report = make_report(selected, history, cutoff, args.mode == "send")
    print(report)
    if args.mode == "send":
        print(send(report, f"market-report/{selected}"))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (NotReady, ValueError, OSError) as error:
        sys.exit(str(error))
