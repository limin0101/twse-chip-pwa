#!/usr/bin/env python3
"""
每日台股盤後公開資料更新腳本（GitHub Actions 用，零外部相依）

功能：
1. 從證交所 TWSE 免驗證碼公開 JSON 端點抓取自選股（預設 6446 藥華藥）：
   - 日收盤價與成交量 (STOCK_DAY)
   - 三大法人買賣超 (T86)
   - 融資融券餘額與變化 (MI_MARGN)
2. 選配：若設定環境變數 FINMIND_TOKEN（FinMind Sponsor 方案），
   透過官方 API 同步分點進出 (TaiwanStockTradingDailyReport)。
3. 選配：自動讀取 repo 內 imports/<代號>/<YYYY-MM-DD>.csv（使用者手動從
   bsr.twse.com.tw 下載後上傳至 GitHub 的官方 CSV），合併進靜態 JSON 以達免費跨裝置同步。
"""

from __future__ import annotations

import csv
import datetime as dt
import io
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = ROOT / "config" / "watchlist.json"
DATA_DIR = ROOT / "data"
IMPORTS_DIR = ROOT / "imports"

TAIPEI_TZ = dt.timezone(dt.timedelta(hours=8))
HEADERS = {
    "User-Agent": "Mozilla/5.0 (compatible; TwseChipPwaBot/1.0; +https://github.com)",
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "zh-TW,zh;q=0.9",
}


def fetch_json(url: str, timeout: int = 20) -> dict | None:
    req = urllib.request.Request(url, headers=HEADERS)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return json.loads(raw)
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        print(f"[WARN] 抓取失敗 {url}: {exc}")
        return None


def parse_num(val: object) -> float:
    if val is None:
        return 0.0
    s = str(val).replace(",", "").replace("+", "").replace(" ", "").strip()
    if s in ("", "--", "X", "N/A", "除權", "除息"):
        return 0.0
    try:
        return float(s)
    except ValueError:
        return 0.0


def roc_to_iso(roc_str: str) -> str | None:
    m = re.match(r"^\s*(\d{2,3})/(\d{1,2})/(\d{1,2})\s*$", str(roc_str or ""))
    if not m:
        return None
    year = int(m.group(1)) + 1911
    return f"{year:04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"


def fetch_stock_day_prices(stock_code: str, months_back: int = 2) -> list[dict]:
    today = dt.datetime.now(TAIPEI_TZ).date()
    records: dict[str, dict] = {}

    y, m = today.year, today.month
    for _ in range(months_back):
        date_param = f"{y:04d}{m:02d}01"
        url = (
            f"https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY"
            f"?date={date_param}&stockNo={urllib.parse.quote(stock_code)}&response=json"
        )
        payload = fetch_json(url)
        if payload and payload.get("stat") == "OK" and payload.get("data"):
            for row in payload["data"]:
                # 欄位：日期, 成交股數, 成交金額, 開盤價, 最高價, 最低價, 收盤價, 漲跌價差, 成交筆數
                if len(row) < 8:
                    continue
                iso_date = roc_to_iso(row[0])
                if not iso_date:
                    continue
                close_p = parse_num(row[6])
                if close_p <= 0:
                    continue
                change = parse_num(row[7])
                prev_close = close_p - change
                change_pct = round((change / prev_close) * 100, 2) if prev_close > 0 else 0.0
                vol_lots = round(parse_num(row[1]) / 1000.0, 2)
                records[iso_date] = {
                    "date": iso_date,
                    "open": parse_num(row[3]),
                    "high": parse_num(row[4]),
                    "low": parse_num(row[5]),
                    "close": close_p,
                    "change": round(change, 2),
                    "changePct": change_pct,
                    "volumeLots": vol_lots,
                }
        time.sleep(1.2)
        m -= 1
        if m == 0:
            m = 12
            y -= 1

    return sorted(records.values(), key=lambda x: x["date"])


def fetch_t86_for_date(date_iso: str, target_codes: set[str]) -> dict[str, dict]:
    yyyymmdd = date_iso.replace("-", "")
    url = (
        f"https://www.twse.com.tw/rwd/zh/fund/T86"
        f"?date={yyyymmdd}&selectType=ALLBUT0999&response=json"
    )
    payload = fetch_json(url)
    results: dict[str, dict] = {}
    if not payload or payload.get("stat") != "OK" or not payload.get("data"):
        return results

    fields = payload.get("fields") or []

    def find_idx(keyword: str, default_idx: int) -> int:
        for i, f in enumerate(fields):
            if keyword in str(f):
                return i
        return default_idx

    idx_foreign = find_idx("外陸資買賣超股數", 4)
    idx_foreign_self = find_idx("外資自營商買賣超股數", 7)
    idx_trust = find_idx("投信買賣超股數", 10)
    idx_dealer = find_idx("自營商買賣超股數", 11)
    idx_total = find_idx("三大法人買賣超股數", len(fields) - 1 if fields else 18)

    for row in payload["data"]:
        code = str(row[0]).strip()
        if code not in target_codes:
            continue
        foreign_shares = parse_num(row[idx_foreign]) + (
            parse_num(row[idx_foreign_self]) if idx_foreign_self < len(row) and idx_foreign_self != idx_foreign else 0.0
        )
        trust_shares = parse_num(row[idx_trust]) if idx_trust < len(row) else 0.0
        dealer_shares = parse_num(row[idx_dealer]) if idx_dealer < len(row) else 0.0
        total_shares = parse_num(row[idx_total]) if idx_total < len(row) else (
            foreign_shares + trust_shares + dealer_shares
        )

        results[code] = {
            "date": date_iso,
            "foreign": round(foreign_shares / 1000.0, 1),
            "trust": round(trust_shares / 1000.0, 1),
            "dealer": round(dealer_shares / 1000.0, 1),
            "total": round(total_shares / 1000.0, 1),
        }
    return results


def fetch_margin_for_date(date_iso: str, target_codes: set[str]) -> dict[str, dict]:
    yyyymmdd = date_iso.replace("-", "")
    url = (
        f"https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN"
        f"?date={yyyymmdd}&selectType=ALL&response=json"
    )
    payload = fetch_json(url)
    results: dict[str, dict] = {}
    if not payload or payload.get("stat") != "OK":
        return results

    tables = payload.get("tables") or []
    stock_table = None
    for t in tables:
        fields = t.get("fields") or []
        if any("股票代號" in str(f) or "代號" in str(f) for f in fields) and t.get("data"):
            stock_table = t
            break

    if not stock_table:
        return results

    # 個股融資融券欄位標準順序：
    # [0]代號 [1]名稱 [2]融資買進 [3]融資賣出 [4]融資現償 [5]融資前日餘額 [6]融資今日餘額
    # [7]融資限額 [8]融券買進 [9]融券賣出 [10]融券現償 [11]融券前日餘額 [12]融券今日餘額
    for row in stock_table["data"]:
        if len(row) < 13:
            continue
        code = str(row[0]).strip()
        if code not in target_codes:
            continue
        m_prev = parse_num(row[5])
        m_today = parse_num(row[6])
        s_prev = parse_num(row[11])
        s_today = parse_num(row[12])
        ratio = round((s_today / m_today) * 100, 2) if m_today > 0 else 0.0
        results[code] = {
            "date": date_iso,
            "marginBalance": round(m_today),
            "marginDiff": round(m_today - m_prev),
            "shortBalance": round(s_today),
            "shortDiff": round(s_today - s_prev),
            "shortMarginRatio": ratio,
        }
    return results


def fetch_finmind_brokers(stock_code: str, date_iso: str, token: str) -> dict | None:
    """選配：若使用者提供 FinMind Sponsor Token，從官方 API 抓取分點日報表"""
    qs = urllib.parse.urlencode(
        {
            "dataset": "TaiwanStockTradingDailyReport",
            "data_id": stock_code,
            "start_date": date_iso,
            "end_date": date_iso,
            "token": token,
        }
    )
    url = f"https://api.finmindtrade.com/api/v4/data?{qs}"
    payload = fetch_json(url)
    if not payload or payload.get("status") != 200 or not payload.get("data"):
        return None

    rows = []
    for item in payload["data"]:
        rows.append(
            {
                "brokerId": str(item.get("securities_trader_id") or "").strip().upper(),
                "brokerName": str(item.get("securities_trader") or "").strip(),
                "price": parse_num(item.get("price")),
                "buyShares": parse_num(item.get("buy")),
                "sellShares": parse_num(item.get("sell")),
            }
        )
    if not rows:
        return None
    return aggregate_broker_rows(stock_code, date_iso, rows, source="api")


def decode_csv_bytes(raw: bytes) -> str:
    if raw.startswith(b"\xef\xbb\xbf"):
        return raw[3:].decode("utf-8", errors="replace")
    utf8_text = raw.decode("utf-8", errors="replace")
    if "\ufffd" not in utf8_text and any(k in utf8_text for k in ("券商", "買進", "序號")):
        return utf8_text
    try:
        return raw.decode("cp950", errors="replace")
    except LookupError:
        return utf8_text


def split_broker_label(raw: str) -> tuple[str, str]:
    cleaned = str(raw or "").replace("\u3000", " ").strip()
    m = re.match(r"^([0-9A-Za-z]{4})\s*(.*)$", cleaned)
    if m:
        bid = m.group(1).upper()
        bname = re.sub(r"\s+", "", m.group(2)) or bid
        return bid, bname
    return cleaned[:6], cleaned or "未知分點"


def aggregate_broker_rows(stock_code: str, date_iso: str, rows: list[dict], source: str) -> dict:
    grouped: dict[str, dict] = {}
    total_buy = 0.0
    total_sell = 0.0
    total_buy_val = 0.0
    total_sell_val = 0.0

    for r in rows:
        bid = r["brokerId"]
        if not bid:
            continue
        b_sh = max(0.0, r["buyShares"])
        s_sh = max(0.0, r["sellShares"])
        price = max(0.0, r["price"])
        if b_sh == 0 and s_sh == 0:
            continue

        total_buy += b_sh
        total_sell += s_sh
        total_buy_val += b_sh * price
        total_sell_val += s_sh * price

        entry = grouped.setdefault(
            bid,
            {
                "id": bid,
                "name": r["brokerName"] or bid,
                "buyShares": 0.0,
                "sellShares": 0.0,
                "buyAmount": 0.0,
                "sellAmount": 0.0,
                "levels": {},
            },
        )
        entry["buyShares"] += b_sh
        entry["sellShares"] += s_sh
        entry["buyAmount"] += b_sh * price
        entry["sellAmount"] += s_sh * price
        if price > 0:
            lv = entry["levels"].setdefault(price, [price, 0.0, 0.0])
            lv[1] += b_sh
            lv[2] += s_sh

    brokers = []
    for b in grouped.values():
        net_sh = b["buyShares"] - b["sellShares"]
        sorted_levels = [
            [lv[0], round(lv[1]), round(lv[2])]
            for _, lv in sorted(b["levels"].items(), key=lambda kv: kv[0])
        ]
        brokers.append(
            {
                "id": b["id"],
                "name": b["name"],
                "buyShares": round(b["buyShares"]),
                "sellShares": round(b["sellShares"]),
                "netShares": round(net_sh),
                "buyLots": round(b["buyShares"] / 1000.0, 3),
                "sellLots": round(b["sellShares"] / 1000.0, 3),
                "netLots": round(net_sh / 1000.0, 3),
                "buyAmount": round(b["buyAmount"]),
                "sellAmount": round(b["sellAmount"]),
                "avgBuyPrice": round(b["buyAmount"] / b["buyShares"], 2) if b["buyShares"] > 0 else 0,
                "avgSellPrice": round(b["sellAmount"] / b["sellShares"], 2) if b["sellShares"] > 0 else 0,
                "levels": sorted_levels,
            }
        )

    vol_shares = round(max(total_buy, total_sell))
    vwap = round((total_buy_val + total_sell_val) / (total_buy + total_sell), 2) if (total_buy + total_sell) > 0 else 0
    return {
        "stockCode": stock_code,
        "date": date_iso,
        "source": source,
        "vwap": vwap,
        "totalVolumeShares": vol_shares,
        "totalVolumeLots": round(vol_shares / 1000.0, 2),
        "brokers": brokers,
    }


def load_repo_import_csvs(stock_code: str) -> list[dict]:
    """解析使用者上傳至 imports/<stock_code>/<YYYY-MM-DD>.csv 的官方 CSV"""
    folder = IMPORTS_DIR / stock_code
    if not folder.exists():
        return []

    parsed_days = []
    for csv_path in sorted(folder.glob("*.csv")):
        m = re.search(r"(20\d{2})[-_]?(\d{2})[-_]?(\d{2})", csv_path.stem)
        if not m:
            continue
        date_iso = f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
        text = decode_csv_bytes(csv_path.read_bytes())
        reader = csv.reader(io.StringIO(text))
        rows = []
        started = False
        for cols in reader:
            if not cols:
                continue
            joined = ",".join(cols)
            if "券商" in joined and "買進" in joined:
                started = True
                continue
            if not started or len(cols) < 5:
                continue
            if parse_num(cols[0]) > 0 and cols[1].strip():
                bid, bname = split_broker_label(cols[1])
                rows.append(
                    {
                        "brokerId": bid,
                        "brokerName": bname,
                        "price": parse_num(cols[2]),
                        "buyShares": parse_num(cols[3]),
                        "sellShares": parse_num(cols[4]),
                    }
                )
            if len(cols) >= 10:
                offset = 6 if len(cols) >= 11 else 5
                if parse_num(cols[offset]) > 0 and cols[offset + 1].strip():
                    bid, bname = split_broker_label(cols[offset + 1])
                    rows.append(
                        {
                            "brokerId": bid,
                            "brokerName": bname,
                            "price": parse_num(cols[offset + 2]),
                            "buyShares": parse_num(cols[offset + 3]),
                            "sellShares": parse_num(cols[offset + 4]),
                        }
                    )
        if rows:
            parsed_days.append(aggregate_broker_rows(stock_code, date_iso, rows, source="csv"))
    return parsed_days


def fetch_intraday_5m(stock_code: str) -> dict[str, list[dict]]:
    """抓取台股近 5 個交易日 5 分鐘盤中分時走勢（09:00–13:30，供當日走勢與盤中轉折圖使用）"""
    url = (
        f"https://query1.finance.yahoo.com/v8/finance/chart/"
        f"{urllib.parse.quote(stock_code)}.TW?interval=5m&range=5d"
    )
    payload = fetch_json(url, timeout=20)
    if not payload:
        return {}

    chart = payload.get("chart") or {}
    results = chart.get("result") or []
    if not results:
        return {}

    item = results[0]
    timestamps = item.get("timestamp") or []
    quotes = ((item.get("indicators") or {}).get("quote") or [{}])[0]
    opens = quotes.get("open") or []
    highs = quotes.get("high") or []
    lows = quotes.get("low") or []
    closes = quotes.get("close") or []
    vols = quotes.get("volume") or []

    by_date: dict[str, list[dict]] = {}
    for idx, ts in enumerate(timestamps):
        if ts is None or idx >= len(closes) or closes[idx] is None:
            continue
        t_local = dt.datetime.fromtimestamp(ts, tz=TAIPEI_TZ)
        date_iso = t_local.strftime("%Y-%m-%d")
        time_str = t_local.strftime("%H:%M")
        # 僅保留台股正常盤中時段（09:00 ~ 13:35）
        if time_str < "09:00" or time_str > "13:35":
            continue
        c = round(float(closes[idx]), 2)
        o = round(float(opens[idx]), 2) if idx < len(opens) and opens[idx] is not None else c
        h = round(float(highs[idx]), 2) if idx < len(highs) and highs[idx] is not None else max(o, c)
        l = round(float(lows[idx]), 2) if idx < len(lows) and lows[idx] is not None else min(o, c)
        v_lots = round((float(vols[idx]) if idx < len(vols) and vols[idx] is not None else 0.0) / 1000.0, 2)
        by_date.setdefault(date_iso, []).append(
            {"t": time_str, "o": o, "h": h, "l": l, "c": c, "v": v_lots}
        )

    return by_date


def merge_by_date(existing: list[dict], incoming: list[dict], limit: int = 60) -> list[dict]:
    by_date = {item["date"]: item for item in existing if item.get("date")}
    for item in incoming:
        if item.get("date"):
            by_date[item["date"]] = item
    return sorted(by_date.values(), key=lambda x: x["date"])[-limit:]


def merge_intraday(existing: dict, incoming: dict, max_days: int = 15) -> dict:
    merged = dict(existing or {})
    for d, bars in (incoming or {}).items():
        if bars:
            merged[d] = bars
    keep_dates = sorted(merged.keys())[-max_days:]
    return {d: merged[d] for d in keep_dates}


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    stocks = config.get("stocks", [{"code": "6446", "name": "藥華藥", "industry": "生技醫療業"}])
    lookback = int(config.get("lookback_days", 20))
    finmind_token = os.environ.get("FINMIND_TOKEN", "").strip()

    target_codes = {s["code"] for s in stocks}
    existing_store: dict[str, dict] = {}
    recent_dates: set[str] = set()

    # 1. 抓取各檔日行情、盤中 5 分鐘走勢並收集最近交易日
    for s in stocks:
        code = s["code"]
        out_path = DATA_DIR / f"{code}.json"
        if out_path.exists():
            try:
                cur = json.loads(out_path.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                cur = {}
        else:
            cur = {}

        if cur.get("isDemo"):
            cur = {}

        prices = fetch_stock_day_prices(code, months_back=2)
        merged_prices = merge_by_date(cur.get("prices", []), prices, limit=60)
        for p in merged_prices[-lookback:]:
            recent_dates.add(p["date"])

        intraday_new = fetch_intraday_5m(code)
        merged_intraday = merge_intraday(cur.get("intraday", {}), intraday_new, max_days=15)

        existing_store[code] = {
            "stockCode": code,
            "stockName": s.get("name", code),
            "industry": s.get("industry", ""),
            "updatedAt": dt.datetime.now(TAIPEI_TZ).isoformat(timespec="seconds"),
            "isDemo": False,
            "prices": merged_prices,
            "intraday": merged_intraday,
            "institutional": cur.get("institutional", []),
            "margin": cur.get("margin", []),
            "brokerDays": cur.get("brokerDays", []),
        }

    # 2. 補齊缺少的三大法人與融資融券日期
    sorted_recent_dates = sorted(recent_dates)[-lookback:]
    for date_iso in sorted_recent_dates:
        need_inst = any(
            not any(x["date"] == date_iso for x in existing_store[c]["institutional"])
            for c in target_codes
        )
        need_margin = any(
            not any(x["date"] == date_iso for x in existing_store[c]["margin"])
            for c in target_codes
        )

        if need_inst:
            t86 = fetch_t86_for_date(date_iso, target_codes)
            for c, rec in t86.items():
                existing_store[c]["institutional"] = merge_by_date(
                    existing_store[c]["institutional"], [rec], limit=60
                )
            time.sleep(1.3)

        if need_margin:
            marg = fetch_margin_for_date(date_iso, target_codes)
            for c, rec in marg.items():
                existing_store[c]["margin"] = merge_by_date(
                    existing_store[c]["margin"], [rec], limit=60
                )
            time.sleep(1.3)

    # 3. 選配 FinMind 分點 API 與 repo imports/ CSV 合併
    for s in stocks:
        code = s["code"]
        repo_csv_days = load_repo_import_csvs(code)
        if repo_csv_days:
            existing_store[code]["brokerDays"] = merge_by_date(
                existing_store[code]["brokerDays"], repo_csv_days, limit=60
            )

        if finmind_token and sorted_recent_dates:
            latest_dates = sorted_recent_dates[-5:]
            existing_dates = {d["date"] for d in existing_store[code]["brokerDays"]}
            for d_iso in latest_dates:
                if d_iso in existing_dates:
                    continue
                fm_day = fetch_finmind_brokers(code, d_iso, finmind_token)
                if fm_day:
                    existing_store[code]["brokerDays"] = merge_by_date(
                        existing_store[code]["brokerDays"], [fm_day], limit=60
                    )
                time.sleep(1.0)

        out_path = DATA_DIR / f"{code}.json"
        out_path.write_text(
            json.dumps(existing_store[code], ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        print(
            f"[OK] {code} {s.get('name', '')}: "
            f"prices={len(existing_store[code]['prices'])}, "
            f"inst={len(existing_store[code]['institutional'])}, "
            f"margin={len(existing_store[code]['margin'])}, "
            f"brokerDays={len(existing_store[code]['brokerDays'])}"
        )

    # 4. 寫出 data/index.json
    index_payload = {
        "updatedAt": dt.datetime.now(TAIPEI_TZ).isoformat(timespec="seconds"),
        "stocks": [
            {
                "code": s["code"],
                "name": s.get("name", s["code"]),
                "industry": s.get("industry", ""),
                "latestDate": existing_store[s["code"]]["prices"][-1]["date"]
                if existing_store[s["code"]]["prices"]
                else None,
            }
            for s in stocks
        ],
    }
    (DATA_DIR / "index.json").write_text(
        json.dumps(index_payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
