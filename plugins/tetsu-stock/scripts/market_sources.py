"""Read public market and announcement sources with explicit observation dates."""

import csv
import html
import io
import json
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from email.utils import parsedate_to_datetime
from urllib.parse import urlencode, urljoin
from xml.etree import ElementTree as ET
from zoneinfo import ZoneInfo

TAIPEI = ZoneInfo("Asia/Taipei")
TW = "https://www.twse.com.tw"
OTC = "https://www.tpex.org.tw"
CBC = "https://www.cbc.gov.tw"
FED = "https://www.federalreserve.gov"
F_RED = f"{FED}/releases/h10/current/"
BREADTH = "https://tetsu811.github.io/cb-dashboard/market_breadth_ma_latest.json"
VIX = "https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv"
MOPS = "https://mops.twse.com.tw/mops/web/t05st01"


def fetch(url):
    return subprocess.check_output(
        ["curl", "--fail", "--silent", "--show-error", "--location", "--proto", "=https",
         "--connect-timeout", "8", "--max-time", "22", "--max-filesize", "9000000",
         "--retry", "1", "--retry-max-time", "24", "--user-agent", "TetsuCourseMarketReport/1.0", url],
        stderr=subprocess.DEVNULL,
    ).decode("utf-8-sig")


def read_all(urls):
    def get(pair):
        key, url = pair
        try:
            return key, fetch(url)
        except (OSError, ValueError, subprocess.SubprocessError):
            return key, None

    with ThreadPoolExecutor(max_workers=6) as pool:
        return dict(pool.map(get, urls.items()))


def date_value(value):
    value = re.sub(r"\D", "", value)
    if len(value) == 7:
        return date(int(value[:3]) + 1911, int(value[3:5]), int(value[5:]))
    if len(value) == 8:
        return date(int(value[:4]), int(value[4:6]), int(value[6:]))
    raise ValueError("invalid date")


def num(value):
    return float(str(value).replace(",", "").strip())


def query(day, path, root=TW):
    return f"{root}{path}?date={day:%Y%m%d}&response=json"


def fund_url(day):
    return f"{TW}/rwd/zh/fund/BFI82U?dayDate={day:%Y%m%d}&type=day&response=json"


def recent_months(day, count):
    """The given day, then the last day of each of the count-1 previous months."""
    months = [day]
    for _ in range(count - 1):
        months.append(months[-1].replace(day=1) - timedelta(days=1))
    return months


def monthly_urls(day, count=3):
    return {f"tw{i}": query(d, "/rwd/zh/afterTrading/FMTQIK") for i, d in enumerate(recent_months(day, count))}


def monthly(raw):
    if raw is None:
        return {}
    payload = json.loads(raw)
    if payload.get("stat") != "OK":
        return {}
    expected = ["日期", "成交金額", "發行量加權股價指數", "漲跌點數"]
    fields = payload["fields"]
    idx = [fields.index(name) for name in expected]
    return {
        date_value(row[idx[0]]): (num(row[idx[1]]), num(row[idx[2]]), num(row[idx[3]]))
        for row in payload["data"]
    }


def dated(raw, day):
    if raw:
        payload = json.loads(raw)
        if str(payload.get("stat", "")).lower() == "ok" and date_value(payload["date"]) == day:
            return payload
    raise ValueError("日期不符或官方尚未公布")


def otc_index(raw, day):
    table = dated(raw, day)["tables"][0]
    fields = table["fields"]
    row = next((r for r in table["data"] if r[0] == "櫃買指數"), None)
    if row is None:
        raise ValueError("缺櫃買指數")
    return num(row[fields.index("收市指數")]), num(row[fields.index("漲跌幅度(%)")])


def otc_details(raw, day):
    table = dated(raw, day)["tables"][0]
    i = table["fields"].index("漲跌")
    symbols = [r[i] for r in table["data"] if re.fullmatch(r"[1-9]\d{3}", r[0])]
    comparable = [num(x) for x in symbols if re.fullmatch(r"[+-]?\d+(?:\.\d+)?", x.strip())]
    counts = (sum(x > 0 for x in comparable), sum(x < 0 for x in comparable), sum(x == 0 for x in comparable))
    return num(table["totalTradingAmount"]), counts if comparable else None


def tw_counts(raw, day):
    table = next(t for t in dated(raw, day)["tables"] if "漲跌證券數" in t.get("title", ""))
    index = table["fields"].index("股票")
    rows = {r[0][:2]: int(num(r[index].split("(")[0])) for r in table["data"]}
    return tuple(rows[k] for k in ("上漲", "下跌", "持平"))


def breadth(raw, day):
    rows = sorted(json.loads(raw)["series"], key=lambda x: x["date"])
    hit = next((i for i, r in enumerate(rows) if date_value(r["date"]) == day), None)
    if hit is None:
        raise ValueError("市場廣度未更新")
    now = rows[hit]["markets"]
    prev = rows[hit-1]["markets"] if hit else {}
    return {
        m: (v["ma60_pct"], v["ma60_above"], v["ma60_denominator"], prev.get(m, {}).get("ma60_pct"))
        for m, v in now.items()
    }


def fund(raw, day):
    data = dated(raw, day)
    rows = {r[0].strip(): num(r[3]) for r in data["data"]}
    return rows["外資及陸資(不含外資自營商)"], rows["投信"]


def vix_series(raw, limit):
    series = {}
    for row in csv.DictReader(io.StringIO(raw)):
        day = datetime.strptime(row["DATE"], "%m/%d/%Y").date()
        if day <= limit:
            series[day] = num(row["CLOSE"])
    return series


def ntd_series(raw, limit):
    pairs = re.findall(r'data-th="標題\(日期\)"[^>]*>\s*<span>([\d/]+)</span>\s*</td>\s*'
                       r'<td data-th="NTD/USD"[^>]*>\s*<span>([\d.]+)</span>', raw)
    return {date_value(d): num(value) for d, value in pairs if date_value(d) <= limit}


def yen_series(raw, limit):
    release = re.search(r"Release Date:\s*([A-Z][a-z]+ \d{1,2}, \d{4})", raw)
    row = re.search(r"<tr\b[^>]*>\s*<th\b[^>]*>\s*JAPAN\s*</th>(.*?)</tr>", raw, re.S)
    if not release or not row:
        raise ValueError("Fed H.10 欄位有變動")
    release_day = datetime.strptime(release.group(1), "%B %d, %Y").date()
    if release_day > limit:
        return {}
    dates = re.findall(r'<th id="a([3-7])"[^>]*>\s*([A-Z][a-z]{2})\.?\s+(\d{1,2})\s*</th>', raw)
    numbers = dict(re.findall(r'<td headers="a([3-7]) a1 r1">\s*([\d.]+)\s*</td>', row.group(1)))
    result = {}
    for i, month, d in dates:
        observed = datetime.strptime(f"{release_day.year} {month} {d}", "%Y %b %d").date()
        if observed > release_day:
            observed = observed.replace(year=release_day.year-1)
        if observed <= limit and i in numbers:
            result[observed] = num(numbers[i])
    return result


def market_urls(day):
    return {
        "counts": query(day, "/rwd/zh/afterTrading/MI_INDEX") + "&type=MS",
        "otc_index": f"{OTC}/www/zh-tw/afterTrading/indexSummary?" + urlencode({"date": f"{day:%Y/%m/%d}", "response": "json"}),
        "otc_quotes": f"{OTC}/www/zh-tw/afterTrading/dailyQuotes?" + urlencode({"date": f"{day:%Y/%m/%d}", "response": "json"}),
        "breadth": BREADTH, "vix": VIX, "ntd": f"{CBC}/tw/lp-645-1.html", "yen": F_RED,
        "fed_news": f"{FED}/feeds/press_monetary.xml",
        "cbc_news": f"{CBC}/tw/lp-302-1.html",
        "tw_news": f"{TW}/rwd/zh/news/feed?type=rss",
        "company_tw": "https://openapi.twse.com.tw/v1/opendata/t187ap04_L",
        "company_otc": f"{OTC}/openapi/v1/mopsfin_t187ap04_O",
    }


def clean(value):
    return " ".join(html.unescape(re.sub(r"<[^>]+>", "", value)).split())


def rss(raw, source):
    rows = []
    for item in ET.fromstring(raw).findall(".//item"):
        title, link, published = [item.findtext(key, "") for key in ("title", "link", "pubDate")]
        if not title or not link.startswith("https://") or not published:
            continue
        try:
            observed = parsedate_to_datetime(published)
            local = observed.astimezone(TAIPEI) if observed.tzinfo else observed.replace(tzinfo=TAIPEI)
        except (TypeError, ValueError):
            continue
        rows.append((local.date(), clean(title), link, source, local))
    return rows


def cbc_news(raw):
    pattern = r'<time[^>]*>\s*(\d{4}-\d\d-\d\d)\s*</time>\s*<a[^>]*href="(/tw/cp-302-[^"]+)"[^>]*>(.*?)</a>'
    return [(date.fromisoformat(day), clean(title), urljoin(CBC, link), "央行", None)
            for day, link, title in re.findall(pattern, raw, re.S)]


def announcements(raw, symbol):
    rows = []
    for item in json.loads(raw):
        fields = {k.strip(): v for k, v in item.items()}
        if fields.get("公司代號", "").strip() != symbol or not fields.get("主旨"):
            continue
        try:
            day = date_value(fields["發言日期"])
            stamp = datetime.strptime(str(fields["發言時間"]).zfill(6), "%H%M%S").time()
        except (KeyError, ValueError):
            continue
        rows.append((day, clean(fields["主旨"]), MOPS, "公開資訊觀測站", datetime.combine(day, stamp, TAIPEI)))
    return rows


def stock_day_url(symbol, month):
    return f"{TW}/rwd/zh/afterTrading/STOCK_DAY?" + urlencode({"date": f"{month:%Y%m}01", "stockNo": symbol, "response": "json"})


def tpex_stock_url(symbol, month):
    return f"{OTC}/www/zh-tw/afterTrading/tradingStock?" + urlencode({"code": symbol, "date": f"{month:%Y/%m}/01", "response": "json"})


def tpex_index_url(month):
    return f"{OTC}/www/zh-tw/indexInfo/inx?" + urlencode({"date": f"{month:%Y/%m}/01", "response": "json"})


def _number(value):
    text = str(value).replace(",", "").strip()
    return float(text) if re.fullmatch(r"[+-]?\d+(?:\.\d+)?", text) else None


def _daily_rows(rows, fields, names, volume_scale):
    """Map date -> (close, volume in shares, ex-rights flag); skip rows without a close."""
    fields = [re.sub(r"\s", "", f) for f in fields]
    day_i, volume_i, close_i, change_i = (fields.index(n) for n in names)
    result = {}
    for row in rows:
        close = _number(row[close_i])
        if close is None or close <= 0:
            continue
        volume = _number(row[volume_i])
        # A change that is not a plain number (TWSE "X0.00", TPEx "除息") marks an ex-rights day.
        ex_rights = _number(row[change_i]) is None
        result[date_value(row[day_i])] = (close, None if volume is None else volume * volume_scale, ex_rights)
    return result


def twse_stock_bars(raw):
    """Return (name, bars) from TWSE STOCK_DAY, or None when TWSE has no such data."""
    payload = json.loads(raw)
    if payload.get("stat") != "OK":
        return None
    parts = payload.get("title", "").split()
    name = parts[2] if len(parts) > 2 else ""
    bars = _daily_rows(payload["data"], payload["fields"], ("日期", "成交股數", "收盤價", "漲跌價差"), 1)
    return name, bars


def tpex_stock_bars(raw):
    """Return (name, bars) from TPEx tradingStock, or None when TPEx has no such data."""
    payload = json.loads(raw)
    tables = payload.get("tables") or []
    if str(payload.get("stat", "")).lower() != "ok" or not tables or not tables[0].get("data"):
        return None
    table = tables[0]
    bars = _daily_rows(table["data"], table["fields"], ("日期", "成交張數", "收盤", "漲跌"), 1000)
    return payload.get("name", ""), bars


def tpex_index_history(raw):
    """Map date -> TPEx index close from the monthly index query."""
    table = json.loads(raw)["tables"][0]
    fields = [re.sub(r"\s", "", f) for f in table["fields"]]
    day_i, close_i = fields.index("日期"), fields.index("收市")
    return {date_value(row[day_i]): num(row[close_i]) for row in table["data"]}
