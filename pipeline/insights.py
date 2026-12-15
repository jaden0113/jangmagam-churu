#!/usr/bin/env python3
"""장마감 츄르 인사이트: 실제로 받을 수 있는 공개 시세에서만 계산한다. 받지 못한 자료는 만들지 않고 '확인 불가'로 적는다.

- S&P 500 200일선 괴리, 미국 반도체(SOX) ↔ 삼성전자·SK하이닉스 동행성
- 외국인·기관 수급(네이버 금융: 종목별 최근 10거래일, 코스피·코스닥 당일치. 일별 이력은 마감 후 직접 쌓는다)
- 삼성전자·SK하이닉스 장중 고가·저가 대비 종가 되돌림(과열·차익실현 신호)
- 미국 10년물 5% 돌파 여부, 2년물·장단기 스프레드(FRED DGS2), 단기금리로 본 금리 방향(FedWatch 확률은 아님)
- 유가(WTI·브렌트) ↔ 원/달러·달러지수·미국 10년물 동조성
- 마감 브리핑 끝에 붙는 '그래서 무엇이 중요한가' 3~5줄(각 줄에 근거 숫자)

CLI: ``insights.py --out /data`` → ``{out}/insights/insights.json`` 을 쓴다(마감 후에는 flows-history.json 도 갱신).
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import traceback
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import requests

import bok
import fxcross
import naver_prices

KST = ZoneInfo("Asia/Seoul")
ET = ZoneInfo("America/New_York")
VERSION = 1
THRESHOLD_10Y = 5.0
STOCKS = {"005930": "삼성전자", "000660": "SK하이닉스"}
YAHOO = {
    "spx": "^GSPC",
    "sox": "^SOX",
    "nasdaq": "^IXIC",
    "wti": "CL=F",
    "brent": "BZ=F",
    "krw": "KRW=X",
    "dxy": "DX-Y.NYB",
    "tnx": "^TNX",
}
WEEKDAYS = "월화수목금토일"
UA = {"User-Agent": "Mozilla/5.0 (compatible; magam-brief)", "Accept": "application/json"}

UNAVAILABLE = [
    {
        "key": "fedwatch",
        "label": "CME FedWatch 확률(원본)",
        "reason": "CME FedWatch는 자동 접근을 막아(HTTP 403) 쓰지 못합니다. 대신 연방기금금리 선물(ZQ)로 계산한 '선물 기반 추정'을 보여 줍니다.",
    },
    {
        "key": "stabilization",
        "label": "증안펀드 가동 여부",
        "reason": "일별 공식 통계가 없어 자동 판단하지 않습니다.",
    },
    {
        "key": "pykrx",
        "label": "pykrx(KRX 투자자별 거래)",
        "reason": "KRX 정보데이터시스템이 로그인을 요구해 자동 수집에 쓰지 못합니다. 네이버 금융 투자자별 매매동향으로 대신합니다.",
    },
    {
        "key": "flows_history",
        "label": "코스피·코스닥 투자자별 순매수 과거 이력",
        "reason": "네이버 금융은 당일치만 제공합니다. 장 마감 후 매일 직접 기록해 쌓으며, 기록이 없는 날은 비워 둡니다.",
    },
]


def log(msg: str) -> None:
    print(f"[insights] {msg}", file=sys.stderr, flush=True)


# ───────────────────────── 숫자 도우미 ─────────────────────────

def pct(a: float, b: float) -> float | None:
    return (a / b - 1) * 100 if b else None


def r2(value: float | None, digits: int = 2) -> float | None:
    return None if value is None else round(value, digits)


def sgn(value: float, digits: int = 2, suffix: str = "%") -> str:
    text = f"{abs(value):,.{digits}f}"
    if round(value, digits) == 0:
        return f"0.{'0' * digits}{suffix}" if digits else f"0{suffix}"
    return f"{'▲' if value > 0 else '▼'}{text}{suffix}"


def fmt_eok(v: int) -> str:
    return f"{'+' if v > 0 else '−' if v < 0 else ''}{abs(v):,}억원"


def won(value: float) -> str:
    return f"{value:,.0f}원"


_DIGIT_BATCHIM = {"0": True, "1": True, "3": True, "6": True, "7": True, "8": True}


def has_batchim(word: str) -> bool:
    for ch in reversed(word.strip()):
        if "가" <= ch <= "힣":
            return (ord(ch) - 0xAC00) % 28 != 0
        if ch.isdigit():
            return _DIGIT_BATCHIM.get(ch, False)
        if ch.isalpha():
            return ch.lower() in "lmnr"
    return False


def josa(word: str, pair: str) -> str:
    """단어 + 조사. pair 는 '은/는', '이/가', '과/와', '을/를' 중 하나(받침 있을 때/없을 때)."""
    with_b, without = pair.split("/")
    return word + (with_b if has_batchim(word) else without)


def parse_int(text: object) -> int | None:
    try:
        return int(str(text).replace(",", "").replace("+", "").strip())
    except ValueError:
        return None


def pearson(xs: list[float], ys: list[float]) -> float | None:
    n = len(xs)
    if n < 8 or n != len(ys):
        return None
    mx, my = sum(xs) / n, sum(ys) / n
    sxx = sum((x - mx) ** 2 for x in xs)
    syy = sum((y - my) ** 2 for y in ys)
    if sxx <= 0 or syy <= 0:
        return None
    return sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / math.sqrt(sxx * syy)


def returns(bars: list[tuple[date, float]]) -> dict[date, float]:
    out: dict[date, float] = {}
    for (_, prev), (day, close) in zip(bars, bars[1:]):
        change = pct(close, prev)
        if change is not None:
            out[day] = change
    return out


def upto(bars: list, end: date) -> list:
    return [bar for bar in bars if (bar[0] if isinstance(bar, tuple) else bar["date"]) <= end]


# ───────────────────────── 자료 수집 ─────────────────────────

def fetch_daily(tickers: dict[str, str], end: date, days: int = 460) -> tuple[dict[str, list[tuple[date, float]]], list[str]]:
    import yfinance as yf

    out: dict[str, list[tuple[date, float]]] = {}
    errors: list[str] = []
    start = (end - timedelta(days=days)).isoformat()
    stop = (end + timedelta(days=1)).isoformat()
    for key, ticker in tickers.items():
        try:
            frame = yf.download(ticker, start=start, end=stop, interval="1d", progress=False, auto_adjust=False, threads=False)
            close = frame["Close"]
            close = close.iloc[:, 0] if hasattr(close, "columns") else close
            bars = [(ts.date(), float(v)) for ts, v in close.dropna().items() if float(v) > 0]
            bars.sort(key=lambda item: item[0])
            if len(bars) < 2:
                raise RuntimeError("데이터가 비어 있습니다")
            out[key] = bars
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{ticker}({type(exc).__name__})")
            log(f"Yahoo {ticker} 실패: {exc}")
    return out, errors


def fetch_stock_trend(code: str) -> list[dict]:
    response = requests.get(f"https://m.stock.naver.com/api/stock/{code}/trend", headers=UA, timeout=15)
    response.raise_for_status()
    return parse_stock_trend(response.json())


def parse_stock_trend(rows: object) -> list[dict]:
    out: list[dict] = []
    if not isinstance(rows, list):
        return out
    for row in rows:
        try:
            day = datetime.strptime(str(row["bizdate"]), "%Y%m%d").date()
            item = {
                "date": day.isoformat(),
                "foreign": parse_int(row["foreignerPureBuyQuant"]),
                "institution": parse_int(row["organPureBuyQuant"]),
                "individual": parse_int(row["individualPureBuyQuant"]),
                "close": parse_int(row["closePrice"]),
                "foreignRatio": float(str(row.get("foreignerHoldRatio", "")).replace("%", "")) if row.get("foreignerHoldRatio") else None,
            }
        except (KeyError, ValueError, TypeError):
            continue
        if None in (item["foreign"], item["institution"], item["close"]):
            continue
        out.append(item)
    out.sort(key=lambda item: item["date"])
    return out


def fetch_index_trend(code: str) -> dict | None:
    response = requests.get(f"https://m.stock.naver.com/api/index/{code}/trend", headers=UA, timeout=15)
    response.raise_for_status()
    return parse_index_trend(response.json())


def parse_index_trend(row: object) -> dict | None:
    if isinstance(row, list):
        row = row[0] if row else None
    if not isinstance(row, dict):
        return None
    try:
        day = datetime.strptime(str(row["bizdate"]), "%Y%m%d").date()
    except (KeyError, ValueError):
        return None
    person, foreign, inst = parse_int(row.get("personalValue")), parse_int(row.get("foreignValue")), parse_int(row.get("institutionalValue"))
    if None in (person, foreign, inst):
        return None
    return {"date": day.isoformat(), "individual": person, "foreign": foreign, "institution": inst}


def fetch_fred(series: list[str], since: str, store: Path | None) -> tuple[dict[str, dict[str, float]], list[str]]:
    import macro_events

    fred = macro_events.Fred(since, store)
    out = {sid: fred.get(sid) for sid in series}
    return out, fred.errors


NAVER_MARKET = {
    "wti": ("energy", "CLcv1"),
    "brent": ("energy", "LCOcv1"),
    "dxy": ("exchange", ".DXY"),
    "krw": ("exchange", "FX_USDKRW"),
    "us10y": ("bond", "US10YT=RR"),
    "us2y": ("bond", "US2YT=RR"),
}
# 삼각 환율 패널 전용(설정·브리핑 상한 처리와 무관하게 따로 받는다)
FX_CROSS_MARKET = {
    "jpykrw": ("exchange", "FX_JPYKRW"),
    "usdjpy": ("exchangeWorld", "USDJPY"),
}
TREASURY_URL = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/current-month/par-yield-curve/csv/current-month.csv"


def parse_treasury_csv(text: str) -> dict[str, dict[str, float]]:
    """미 재무부 일일 par yield curve CSV → {YYYY-MM-DD: {'2Y': 4.84, '10Y': 5.06, '3M': 4.32}}."""
    import csv
    import io

    wanted = {"3 Mo": "3M", "2 Yr": "2Y", "10 Yr": "10Y"}
    out: dict[str, dict[str, float]] = {}
    for row in csv.DictReader(io.StringIO(text)):
        raw_day = (row.get("Date") or "").strip()
        try:
            month, day, year = (int(x) for x in raw_day.split("/"))
            iso = date(year, month, day).isoformat()
        except ValueError:
            continue
        values: dict[str, float] = {}
        for col, name in wanted.items():
            try:
                values[name] = float(row[col])
            except (KeyError, TypeError, ValueError):
                pass
        if values:
            out[iso] = values
    return out


def fetch_treasury() -> dict[str, dict[str, float]]:
    response = requests.get(TREASURY_URL, headers={"User-Agent": UA["User-Agent"]}, timeout=20)
    response.raise_for_status()
    parsed = parse_treasury_csv(response.text)
    if not parsed:
        raise RuntimeError("재무부 par 수익률 CSV 가 비어 있습니다")
    return parsed


# ───────────────────────── 확정(마감) 시세만 쓰기 ─────────────────────────
# 날짜 라벨('미국 12/1 종가')이 붙는 값은 그 날의 확정 값이어야 한다. 야후 일봉은 장중에도 오늘 봉이 만들어져 값이 계속 바뀌므로
# 마감 시각이 지난 봉만 쓴다. 네이버 일별 시세는 각 행의 체결 시각이 마감 이후인 행만 쓴다.

def _et_close(day: date, hh: int, mm: int) -> datetime:
    return datetime(day.year, day.month, day.day, hh, mm, tzinfo=ET)


def final_bars(bars: list[tuple[date, float]], now: datetime, close_hm: tuple[int, int] = (17, 30)) -> list[tuple[date, float]]:
    """미국 동부 기준 close_hm 이후에야 그 날 봉을 확정으로 본다(주말 봉은 날짜 그대로 확정)."""
    now = now.astimezone(ET)
    return [bar for bar in bars if bar[0].weekday() >= 5 or now >= _et_close(bar[0], *close_hm)]


def settled_rows(rows: list[dict], now: datetime, grace_min: int = 3) -> list[dict]:
    """네이버 일별 행 중 마감된 행만. 시각이 있는 행은 max(체결 시각, 그 날 17:00 ET)+여유 이후일 때 확정으로 본다."""
    now = now.astimezone(ET)
    out = []
    for r in rows:
        if r.get("ts") is None:
            out.append(r)
            continue
        at = max(r["ts"].astimezone(ET), _et_close(r["date"], 17, 0))
        if now >= at + timedelta(minutes=grace_min):
            out.append(r)
    return out


def rows_reliable(rows: list[dict]) -> bool:
    """마지막 행이 값 정체(보합·시고저종 동일)이거나 행이 너무 적으면 믿지 않는다(브렌트 cv1 이 만기 교체 때 며칠 멈춘 적 있음)."""
    return len(rows) >= 6 and not rows[-1].get("flat", False)


def to_bars(rows: list[dict]) -> list[tuple[date, float]]:
    return [(r["date"], r["close"]) for r in rows]


def krw_rows_as_tuples(rows: list[dict]) -> list[tuple[date, float]]:
    return [(r["date"], float(r["close"])) for r in rows]


def settle(raw: dict, now: datetime) -> tuple[dict[str, list[tuple[date, float]]], dict[str, dict]]:
    """날짜 라벨용 확정 시계열과 출처 메타. 유가·달러지수는 네이버 일별 정산·마감 행을 우선하고, 못 쓰면 야후의 마감된 봉을 쓴다.
    원/달러는 서울 하나은행 고시(네이버) 한 계열만 쓴다(오늘 행은 장중 고시라 live=True)."""
    yahoo, naver = raw.get("yahoo", {}), raw.get("naver", {})
    series: dict[str, list[tuple[date, float]]] = {}
    meta: dict[str, dict] = {}
    now_kst = now.astimezone(KST)
    yahoo_close = {"wti": (17, 30), "brent": (17, 30), "dxy": (17, 30), "tnx": (16, 30), "spx": (16, 30), "sox": (16, 30), "nasdaq": (16, 30)}
    for key in ("wti", "brent", "dxy"):
        rows = settled_rows(naver.get(key) or [], now)
        if rows_reliable(rows):
            series[key], meta[key] = to_bars(rows), {"source": "네이버 금융(일별 정산·마감)", "live": False}
        elif yahoo.get(key):
            series[key], meta[key] = final_bars(yahoo[key], now, yahoo_close[key]), {"source": "Yahoo Finance(마감된 일봉)", "live": False}
    krw_rows = naver.get("krw") or []
    if len(krw_rows) >= 6:
        bars = to_bars(krw_rows)
        meta["krw"] = {"source": "네이버 금융(하나은행 고시)", "live": krw_rows[-1]["date"] >= now_kst.date()}
        hana = (raw.get("naverLive") or {}).get("krw")
        if hana:
            # 목록의 마지막 행은 고시회차가 이어지는 동안 현재 고시와 같이 움직인다. 두 출처를 섞지 않고 현재 고시로 마지막 행을 맞춘다.
            merged, info = naver_prices.attach_fx_live(krw_rows_as_tuples(krw_rows), hana)
            if info and info["date"] <= now_kst.date():
                bars = merged
                meta["krw"].update({"live": info.get("status") == "OPEN" or info["date"] >= now_kst.date(), "hana": info, "round": info.get("round")})
        series["krw"] = bars
    elif yahoo.get("krw"):
        series["krw"] = yahoo["krw"]
        meta["krw"] = {"source": "Yahoo Finance(대체, 서울 고시와 기준이 다를 수 있음)", "live": False}
    for key in ("tnx", "spx", "sox", "nasdaq"):
        if yahoo.get(key):
            series[key] = final_bars(yahoo[key], now, yahoo_close[key])
            meta[key] = {"source": "Yahoo Finance(마감된 일봉)", "live": False}
    if "tnx" not in series or len(series["tnx"]) < 2:
        rows = settled_rows(naver.get("us10y") or [], now)
        if len(rows) >= 6:
            series["tnx"], meta["tnx"] = to_bars(rows), {"source": "네이버 금융(미국 10년물 마감)", "live": False}
    return series, meta


def collect(end: date, store: Path | None = None) -> dict:
    """계산에 필요한 원자료를 모은다. 못 받은 항목은 errors 에 남기고 비워 둔다."""
    errors: list[str] = []
    yahoo, yerr = fetch_daily(YAHOO, end)
    errors += yerr
    kr: dict[str, list[dict]] = {}
    for code in STOCKS:
        try:
            kr[code] = naver_prices.fetch_naver_ohlc(code, end - timedelta(days=170), end)
        except Exception as exc:  # noqa: BLE001
            errors.append(f"네이버 일봉 {code}({type(exc).__name__})")
            log(f"네이버 일봉 {code} 실패: {exc}")
    trends: dict[str, list[dict]] = {}
    for code in STOCKS:
        try:
            trends[code] = fetch_stock_trend(code)
        except Exception as exc:  # noqa: BLE001
            errors.append(f"네이버 수급 {code}({type(exc).__name__})")
            log(f"네이버 수급 {code} 실패: {exc}")
    index_trend: dict[str, dict | None] = {}
    for code in ("KOSPI", "KOSDAQ"):
        try:
            index_trend[code] = fetch_index_trend(code)
        except Exception as exc:  # noqa: BLE001
            index_trend[code] = None
            errors.append(f"네이버 지수수급 {code}({type(exc).__name__})")
            log(f"네이버 지수수급 {code} 실패: {exc}")
    index_bars: dict[str, list[tuple[date, float]]] = {}
    for code in ("KOSPI", "KOSDAQ"):
        try:
            index_bars[code] = naver_prices.fetch_naver_bars(code, end - timedelta(days=60), end, index=True)
        except Exception as exc:  # noqa: BLE001
            errors.append(f"네이버 지수일봉 {code}({type(exc).__name__})")
    naver_mkt: dict[str, list[dict]] = {}
    for key, (kind, code) in NAVER_MARKET.items():
        try:
            naver_mkt[key] = naver_prices.fetch_naver_market(kind, code, 40)
        except Exception as exc:  # noqa: BLE001
            errors.append(f"네이버 마켓인덱스 {code}({type(exc).__name__})")
            log(f"네이버 마켓인덱스 {code} 실패: {exc}")
    for key, (kind, code) in FX_CROSS_MARKET.items():
        try:
            naver_mkt[key] = naver_prices.fetch_naver_market(kind, code, 60)
        except Exception as exc:  # noqa: BLE001
            errors.append(f"네이버 환율 {code}({type(exc).__name__})")
            log(f"네이버 환율 {code} 실패: {exc}")
    naver_live: dict[str, dict] = {}
    try:
        naver_live["krw"] = naver_prices.fetch_naver_fx_live()
    except Exception as exc:  # noqa: BLE001
        errors.append(f"네이버 원/달러 현재 고시({type(exc).__name__})")
        log(f"네이버 원/달러 현재 고시 실패: {exc}")
    try:
        naver_live["jpykrw"] = naver_prices.fetch_naver_fx_live(code="FX_JPYKRW")
    except Exception as exc:  # noqa: BLE001
        errors.append(f"네이버 원/엔 현재 고시({type(exc).__name__})")
        log(f"네이버 원/엔 현재 고시 실패: {exc}")
    treasury: dict[str, dict[str, float]] = {}
    try:
        treasury = fetch_treasury()
    except Exception as exc:  # noqa: BLE001
        errors.append(f"재무부 par({type(exc).__name__})")
        log(f"재무부 par 실패: {exc}")
    fred: dict[str, dict[str, float]] = {}
    try:
        fred, ferr = fetch_fred(["DGS2", "DGS10", "DTB3", "DFF"], (end - timedelta(days=60)).isoformat(), store)
        errors += ferr
    except Exception as exc:  # noqa: BLE001
        errors.append(f"FRED({type(exc).__name__})")
    zq: dict[str, list[tuple[date, float]]] = {}
    try:
        tickers = {}
        y, m = end.year, end.month
        for _ in range(3):
            tickers[f"{y}-{m:02d}"] = zq_ticker(y, m)
            y, m = (y + 1, 1) if m == 12 else (y, m + 1)
        zq, zerr = fetch_daily(tickers, end, days=20)
        errors += [f"연방기금선물 {e}" for e in zerr]
    except Exception as exc:  # noqa: BLE001
        errors.append(f"연방기금선물({type(exc).__name__})")
    return {"yahoo": yahoo, "zq": zq, "kr": kr, "trends": trends, "indexTrend": index_trend, "indexBars": index_bars, "fred": fred, "naver": naver_mkt, "naverLive": naver_live, "treasury": treasury, "errors": errors}


# ───────────────────────── 계산 ─────────────────────────

def sp200(bars: list[tuple[date, float]]) -> dict:
    """S&P 500 종가의 200거래일 이동평균 대비 괴리."""
    if len(bars) < 201:
        return {"available": False, "reason": f"200일선을 계산할 종가가 부족합니다(보유 {len(bars)}일)."}
    closes = [c for _, c in bars]

    def gap_at(idx: int) -> tuple[float, float]:
        window = closes[idx - 199 : idx + 1]
        ma = sum(window) / 200
        return ma, (closes[idx] / ma - 1) * 100

    last = len(closes) - 1
    ma, gap = gap_at(last)
    _, prev_gap = gap_at(last - 1)
    _, gap5 = gap_at(last - 5) if last >= 204 else (0.0, None)
    ma_prev20 = sum(closes[last - 219 : last - 19]) / 200 if last >= 219 else None
    streak = 0
    for idx in range(last, 199, -1):
        if gap_at(idx)[1] >= 0:
            streak += 1
        else:
            break
    if gap >= 10:
        zone = "과열 구간(200일선 +10% 이상)"
    elif gap >= 5:
        zone = "200일선 위로 벌어진 구간(+5~10%)"
    elif gap >= 0:
        zone = "200일선 위(상승 추세 유지)"
    else:
        zone = "200일선 아래(추세 약화)"
    return {
        "available": True,
        "asOf": bars[-1][0].isoformat(),
        "close": r2(closes[last]),
        "ma200": r2(ma),
        "gapPct": r2(gap),
        "prevGapPct": r2(prev_gap),
        "gap5dAgoPct": r2(gap5),
        "maSlope20dPct": r2(pct(ma, ma_prev20)) if ma_prev20 else None,
        "daysAbove": streak,
        "zone": zone,
        "crossedUp": bool(prev_gap < 0 <= gap),
        "crossedDown": bool(prev_gap >= 0 > gap),
        "read": f"S&P 500 {closes[last]:,.2f}은 200일선 {ma:,.2f}보다 {gap:+.2f}% {'높습니다' if gap >= 0 else '낮습니다'}. "
        + ("전일 200일선 아래에서 다시 위로 올라왔습니다. " if prev_gap < 0 <= gap else "전일 200일선 위에서 아래로 내려왔습니다. " if prev_gap >= 0 > gap else "")
        + f"{zone}입니다.",
    }


def intraday_gap(rows: list[dict], prev_close_of_first: float | None = None) -> list[dict]:
    """일봉 행(시고저종)마다 전일 종가 대비 고가·저가·종가 %와 고가 대비 되돌림(%p)."""
    out: list[dict] = []
    for prev, row in zip(rows, rows[1:]):
        base = prev["close"]
        high, low, close = pct(row["high"], base), pct(row["low"], base), pct(row["close"], base)
        if None in (high, low, close):
            continue
        give_back = high - close
        bounce = close - low
        flag = None
        if high >= 5 and give_back >= 3:
            flag = "profit_taking"
        elif high >= 3 and give_back >= 2:
            flag = "fade"
        elif low <= -5 and bounce >= 3:
            flag = "rebound"
        out.append(
            {
                "date": row["date"].isoformat(),
                "prevClose": base,
                "open": row["open"],
                "high": row["high"],
                "low": row["low"],
                "close": row["close"],
                "highPct": r2(high),
                "lowPct": r2(low),
                "closePct": r2(close),
                "giveBackPp": r2(give_back),
                # 장중 고점 대비 되돌림률: 종가가 그날 고가보다 몇 % 낮은가(고가 기준, 0 이면 고가 마감)
                "fromHighPct": r2(pct(row["close"], row["high"])),
                "bouncePp": r2(bounce),
                "flag": flag,
            }
        )
    return out


FLAG_TEXT = {
    "profit_taking": "과열 후 차익실현 신호",
    "fade": "장중 상승분 일부 반납",
    "rebound": "장중 급락 후 저점 반등",
}


def intraday_block(kr: dict[str, list[dict]], end: date, partial: date | None) -> dict:
    out: dict = {"items": {}, "basis": "전일 종가는 KRX 일봉 기준(네이버 통합시세의 NXT 포함 전일가와 다를 수 있음)."}
    for code, rows in kr.items():
        series = intraday_gap(upto(rows, end))
        if not series:
            continue
        last = series[-1]
        flagged = last["flag"]
        text = None
        if flagged:
            text = (
                f"{STOCKS[code]} 장중 {last['highPct']:+.2f}%({won(last['high'])})까지 올랐다가 {last['closePct']:+.2f}%({won(last['close'])})"
                f"{'(장중 현재가)' if partial and last['date'] == partial.isoformat() else '에 마감'} — 고가 대비 {last['giveBackPp']:.2f}%p 되돌림, {FLAG_TEXT[flagged]}."
                if flagged != "rebound"
                else f"{STOCKS[code]} 장중 {last['lowPct']:+.2f}%({won(last['low'])})까지 밀렸다가 {last['closePct']:+.2f}%로 회복 — 저점 대비 {last['bouncePp']:.2f}%p 반등."
            )
        out["items"][code] = {
            "name": STOCKS[code],
            "latest": last,
            "partial": bool(partial and last["date"] == partial.isoformat()),
            "recent": series[-6:],
            "flagText": FLAG_TEXT.get(flagged) if flagged else None,
            "read": text,
        }
    out["rule"] = "고가 +5% 이상이고 종가가 고가보다 3%p 이상 낮으면 '과열 후 차익실현', 고가 +3% 이상·2%p 이상이면 '상승분 반납'."
    return out


def semis_sync(sox: list[tuple[date, float]], kr: dict[str, list[dict]], end: date, partial: date | None) -> dict:
    """미국 반도체지수 일간 수익률 ↔ 다음 한국 거래일 삼성전자·SK하이닉스 수익률."""
    if len(sox) < 30 or not kr:
        return {"available": False, "reason": "SOX 또는 한국 종목 일봉이 부족합니다."}
    # 한국 장 end 일에 반영되는 미국 장은 end 보다 앞선 날짜(end 당일 미국 장은 한국 마감 뒤에 열린다)
    sox_ret = {d: v for d, v in returns(upto(sox, end)).items() if d < end}
    if not sox_ret:
        return {"available": False, "reason": "SOX 일간 수익률이 없습니다."}
    stocks: dict = {}
    for code, rows in kr.items():
        bars = [(r["date"], r["close"]) for r in upto(rows, end)]
        kr_ret = returns(bars)
        kr_days = sorted(kr_ret)
        pairs: list[tuple[float, float]] = []
        latest = None
        for day in sorted(sox_ret):
            nxt = next((d for d in kr_days if d > day), None)
            if nxt is None:
                continue
            if partial and nxt == partial:
                latest = {"soxDate": day.isoformat(), "krDate": nxt.isoformat(), "sox": sox_ret[day], "kr": kr_ret[nxt]}
                continue
            pairs.append((sox_ret[day], kr_ret[nxt]))
            latest = {"soxDate": day.isoformat(), "krDate": nxt.isoformat(), "sox": sox_ret[day], "kr": kr_ret[nxt]}
        recent = pairs[-60:]
        xs, ys = [p[0] for p in recent], [p[1] for p in recent]
        same = sum(1 for x, y in recent if (x > 0) == (y > 0)) / len(recent) * 100 if recent else None
        corr = pearson(xs, ys)
        stocks[code] = {
            "name": STOCKS[code],
            "latest": {k: (r2(v) if isinstance(v, float) else v) for k, v in latest.items()} if latest else None,
            "samples": len(recent),
            "sameDirectionPct": r2(same, 0),
            "corr": r2(corr),
        }
    last_sox_day = max(sox_ret)
    sox_last = sox_ret[last_sox_day]
    reacted = [s["latest"] for s in stocks.values() if s["latest"] and s["latest"]["soxDate"] == last_sox_day.isoformat()]
    moves = [x["kr"] for x in reacted]
    if not moves:
        verdict, read = "pending", f"SOX {sox_last:+.2f}%({last_sox_day.month}/{last_sox_day.day}) — 한국 반응은 아직 없습니다."
    else:
        agree = [m for m in moves if (m > 0) == (sox_last > 0)]
        part = "(장중 잠정)" if partial and reacted and reacted[0]["krDate"] == partial.isoformat() else ""
        names = " · ".join(f"{s['name']} {s['latest']['kr']:+.2f}%" for s in stocks.values() if s["latest"] and s["latest"]["soxDate"] == last_sox_day.isoformat())
        if len(agree) == len(moves):
            verdict = "sync"
            read = f"SOX {sox_last:+.2f}%({last_sox_day.month}/{last_sox_day.day}) → {names}{part}: 같은 방향으로 움직였습니다."
        elif not agree:
            verdict = "diverge"
            read = f"SOX {sox_last:+.2f}%({last_sox_day.month}/{last_sox_day.day}) ↔ {names}{part}: 방향이 엇갈렸습니다."
        else:
            verdict = "partial"
            read = f"SOX {sox_last:+.2f}%({last_sox_day.month}/{last_sox_day.day}) → {names}{part}: 한 종목만 따라갔습니다."
    strongest = max((s for s in stocks.values() if s["corr"] is not None), key=lambda s: abs(s["corr"]), default=None)
    note = None
    if strongest:
        note = f"최근 {strongest['samples']}쌍 기준 상관 {strongest['corr']:+.2f}, 같은 방향 {strongest['sameDirectionPct']:.0f}% ({strongest['name']}). 상관이 낮으면 동행은 우연일 수 있습니다."
    return {
        "available": True,
        "soxDate": last_sox_day.isoformat(),
        "soxPct": r2(sox_last),
        "verdict": verdict,
        "read": read,
        "stocks": stocks,
        "note": note,
        "krPartial": bool(partial),
    }


def week_closes(bars: list[tuple[date, float]]) -> list[tuple[date, float, int]]:
    """일봉 → 주(월~금) 마지막 거래일의 (날짜, 종가, 원래 인덱스)."""
    out: list[tuple[date, float, int]] = []
    for i, (d, v) in enumerate(bars):
        key = d.isocalendar()[:2]
        if out and out[-1][0].isocalendar()[:2] == key:
            out[-1] = (d, v, i)
        else:
            out.append((d, v, i))
    return out


def week_done(day: date, has_later: bool, today: date) -> bool:
    """주간 값이 확정인지: 다음 주 일봉이 있거나, 그 주 금요일이 이미 지났거나(오늘이 그 다음 날 이후) 마지막 거래일이 금요일."""
    if has_later:
        return True
    friday = day + timedelta(days=4 - day.weekday())
    return today > friday


def sp200_weekly(bars: list[tuple[date, float]], today: date, weeks: int = 12) -> dict:
    """S&P 500 주간 종가와 그 날짜의 200일 이동평균·괴리(확정된 일봉만)."""
    closes = [v for _, v in bars]
    wk = week_closes(bars)
    rows: list[dict] = []
    for n, (d, v, i) in enumerate(wk):
        if i < 199:
            continue
        ma = sum(closes[i - 199 : i + 1]) / 200
        prev_close = wk[n - 1][1] if n else None
        rows.append(
            {
                "week": d.isoformat(),
                "close": r2(v),
                "ma200": r2(ma),
                "gapPct": r2(pct(v, ma)),
                "wkPct": r2(pct(v, prev_close)) if prev_close else None,
                "done": week_done(d, n + 1 < len(wk), today),
            }
        )
    rows = rows[-weeks:]
    if not rows:
        return {"available": False, "reason": "200일선을 계산할 만큼 일봉이 없습니다."}
    above = sum(1 for r in rows if r["done"] and r["gapPct"] is not None and r["gapPct"] >= 0)
    done_n = sum(1 for r in rows if r["done"])
    return {"available": True, "rows": rows, "aboveWeeks": above, "doneWeeks": done_n}


def semis_weekly(sox: list[tuple[date, float]], kr: dict[str, list[dict]], today: date, weeks: int = 26) -> dict:
    """같은 주(월~금) 주간 수익률: SOX vs 삼성전자·SK하이닉스. 상관·같은 방향 비율은 확정된 주만 쓴다."""
    if len(sox) < 30 or not kr:
        return {"available": False, "reason": "SOX 또는 한국 종목 일봉이 부족합니다."}
    def wret(bars: list[tuple[date, float]]) -> dict[tuple[int, int], tuple[date, float, bool]]:
        wk = week_closes(bars)
        out = {}
        for n in range(1, len(wk)):
            d, v, _ = wk[n]
            out[d.isocalendar()[:2]] = (d, pct(v, wk[n - 1][1]), week_done(d, n + 1 < len(wk), today))
        return out
    s = wret(sox)
    k = {code: wret([(r["date"], r["close"]) for r in rows]) for code, rows in kr.items()}
    keys = sorted(s)[-weeks:]
    rows = []
    for key in keys:
        d, sv, sdone = s[key]
        row = {"week": d.isoformat(), "sox": r2(sv), "done": sdone}
        for code, m in k.items():
            if key in m:
                row[code] = r2(m[key][1])
                row["done"] = row["done"] and m[key][2]
            else:
                row[code] = None
        rows.append(row)
    stats = {}
    for code in kr:
        pairs = [(r["sox"], r[code]) for r in rows if r["done"] and r[code] is not None and r["sox"] is not None]
        same = sum(1 for x, y in pairs if (x > 0) == (y > 0)) / len(pairs) * 100 if pairs else None
        stats[code] = {"name": STOCKS[code], "samples": len(pairs), "corr": r2(pearson([p[0] for p in pairs], [p[1] for p in pairs])), "sameDirectionPct": r2(same, 0)}
    return {"available": True, "rows": rows[-8:], "stats": stats, "weeks": len(keys), "basis": "같은 주(월~금) 마지막 거래일 종가끼리의 주간 수익률. 미국 주간은 한국 주간보다 하루 늦게 끝나요."}


def weekly_block(spx: list[tuple[date, float]], sox: list[tuple[date, float]], kr: dict[str, list[dict]], end: date, now: datetime, partial: date | None = None) -> dict:
    """주간 보기. 미국은 마감된 일봉(settle), 한국은 장중 잠정 일봉(partial)을 뺀 확정 일봉만 쓴다."""
    today = now.astimezone(ET).date() if now.tzinfo else end
    sp = sp200_weekly(spx, today) if spx else {"available": False, "reason": "S&P 500 일봉을 받지 못했습니다."}
    kr_done = {code: [r for r in rows if r["date"] <= end and r["date"] != partial] for code, rows in kr.items()}
    return {"sp200": sp, "semis": semis_weekly(sox, kr_done, now.date())}


def ret_on(bars: list[tuple[date, float]], day: date, unit: str = "pct") -> float | None:
    for prev, cur in zip(bars, bars[1:]):
        if cur[0] == day:
            return (cur[1] - prev[1]) * 100 if unit == "bp" else pct(cur[1], prev[1])
    return None


def move_summary(bars: list[tuple[date, float]], unit: str = "pct") -> dict | None:
    if len(bars) < 6:
        return None
    last, prev, five = bars[-1], bars[-2], bars[-6]
    if unit == "bp":
        d1, d5 = (last[1] - prev[1]) * 100, (last[1] - five[1]) * 100
    else:
        d1, d5 = pct(last[1], prev[1]), pct(last[1], five[1])
    return {"asOf": last[0].isoformat(), "value": r2(last[1], 3), "prev": r2(prev[1], 3), "d1": r2(d1), "d5": r2(d5), "unit": unit}


def oil_panel(yahoo: dict[str, list[tuple[date, float]]], end: date, meta: dict[str, dict] | None = None) -> dict:
    """유가 충격이 환율·달러·금리로 번지는지. 입력은 settle() 이 만든 확정 시계열(날짜 라벨이 붙어도 값이 바뀌지 않는다)."""
    need = [k for k in ("wti", "krw", "dxy", "tnx") if k in yahoo]
    if "wti" not in yahoo:
        return {"available": False, "reason": "WTI 선물 시세를 받지 못했습니다."}
    s = {k: upto(v, end) for k, v in yahoo.items() if k in ("wti", "brent", "krw", "dxy", "tnx")}
    moves = {k: move_summary(v, "bp" if k == "tnx" else "pct") for k, v in s.items()}
    for key, m in moves.items():
        if m and meta and key in meta:
            m["source"] = meta[key]["source"]
            m["live"] = bool(meta[key].get("live"))
            hana = meta[key].get("hana")
            # 하나은행 고시의 등락(원)·등락률을 그대로 쓴다(전일 종가가 우리 일별 계열과 같을 때만). 원 단위로 반올림한 값으로 계산하지 않는다.
            if hana and hana.get("ratio") is not None and abs(m["value"] - hana["price"]) < 0.005 and abs(m["prev"] - hana["prevClose"]) < 0.05:
                m["d1"] = hana["ratio"]
                m["change"] = hana["change"]
                if hana.get("round"):
                    m["round"] = hana["round"]
    day = s["wti"][-1][0]
    same = {
        "krw": ret_on(s["krw"], day) if "krw" in s else None,
        "dxy": ret_on(s["dxy"], day) if "dxy" in s else None,
        "tnx": ret_on(s["tnx"], day, "bp") if "tnx" in s else None,
    }
    wti_d1 = moves["wti"]["d1"] if moves.get("wti") else None
    shock = bool(wti_d1 is not None and (abs(wti_d1) >= 3 or abs(moves["wti"]["d5"] or 0) >= 8))
    spread = 0
    detail = []
    if same["krw"] is not None and wti_d1 is not None and same["krw"] * wti_d1 > 0 and abs(same["krw"]) >= 0.2:
        spread += 1
        detail.append(f"원/달러 {same['krw']:+.2f}%")
    if same["dxy"] is not None and wti_d1 is not None and same["dxy"] * wti_d1 > 0 and abs(same["dxy"]) >= 0.2:
        spread += 1
        detail.append(f"달러지수 {same['dxy']:+.2f}%")
    if same["tnx"] is not None and wti_d1 is not None and same["tnx"] * wti_d1 > 0 and abs(same["tnx"]) >= 3:
        spread += 1
        detail.append(f"미국 10년물 {same['tnx']:+.1f}bp")
    corr: dict = {}
    wr = returns(s["wti"][-45:])
    for key, unit in (("krw", "pct"), ("dxy", "pct"), ("tnx", "bp")):
        if key not in s:
            continue
        other = returns(s[key][-45:]) if unit == "pct" else {b[0]: (b[1] - a[1]) * 100 for a, b in zip(s[key][-45:], s[key][-44:])}
        days = sorted(set(wr) & set(other))[-20:]
        corr[key] = r2(pearson([wr[d] for d in days], [other[d] for d in days])) if len(days) >= 12 else None
    note = None
    brent = moves.get("brent")
    if brent and wti_d1 is not None and brent["d1"] is not None and wti_d1 * brent["d1"] < 0 and abs(wti_d1 - brent["d1"]) > 5:
        note = "WTI와 브렌트의 방향이 다릅니다. 선물 근월물 교체(만기) 영향일 수 있어 두 값을 그대로 비교하지 마세요."
    if wti_d1 is None:
        read = "유가 등락을 계산하지 못했습니다."
    elif shock:
        read = f"WTI {wti_d1:+.2f}%({day.month}/{day.day}) 급변. 같은 날 {', '.join(detail) if detail else '환율·달러·금리 동반 움직임은 뚜렷하지 않음'} → 번짐 {spread}/3."
    else:
        read = f"WTI {wti_d1:+.2f}%로 큰 충격은 없습니다. 환율·금리와의 동조 신호 {spread}/3."
    return {
        "available": True,
        "asOf": day.isoformat(),
        "basis": "유가·달러지수는 마감된 정산·종가, 원/달러는 서울 하나은행 고시(네이버 금융). 장중 값으로 날짜 라벨을 붙이지 않습니다.",
        "moves": moves,
        "sameDay": {k: r2(v, 2 if k != "tnx" else 1) for k, v in same.items()},
        "shock": shock,
        "spread": spread,
        "spreadDetail": detail,
        "corr20": corr,
        "read": read,
        "note": note or "선물 근월물 기준이라 만기 교체 때 값이 튈 수 있습니다.",
        "missing": [k for k in ("wti", "brent", "krw", "dxy", "tnx") if k not in s],
        "ruleText": "유가 일간 ±3% 또는 5일 ±8%면 '충격', 같은 날 원/달러·달러지수 ±0.2% 이상, 10년물 ±3bp 이상이 같은 방향이면 번짐으로 셉니다." if need else "",
    }


def last_fred(series: dict[str, float], end: date) -> tuple[str, float] | None:
    items = sorted((k, v) for k, v in series.items() if k <= end.isoformat())
    return items[-1] if items else None


def _iso_series(bars: list[tuple[date, float]]) -> dict[str, float]:
    return {d.isoformat(): v for d, v in bars}


def pick_spread(sources: list[tuple[str, dict[str, float], dict[str, float]]], end: date) -> dict | None:
    """(이름, 10년물{날짜:값}, 2년물{날짜:값}) 후보 중 '같은 날짜'에 둘 다 있는 가장 최근 날의 10Y−2Y. 날짜가 같은 값끼리만 뺀다.
    최근 날짜가 같으면 앞선 후보(공식 출처)를 쓴다."""
    best: dict | None = None
    for name, ten, two in sources:
        common = sorted(d for d in set(ten) & set(two) if d <= end.isoformat())
        if not common:
            continue
        day = common[-1]
        if best is None or day > best["asOf"]:
            best = {"asOf": day, "source": name, "ten": ten[day], "two": two[day], "bp": (ten[day] - two[day]) * 100}
    return best


def rates_block(
    yahoo: dict[str, list[tuple[date, float]]],
    fred: dict[str, dict[str, float]],
    end: date,
    now: datetime | None = None,
    naver: dict[str, list[dict]] | None = None,
    treasury: dict[str, dict[str, float]] | None = None,
    settled: dict[str, list[tuple[date, float]]] | None = None,
) -> dict:
    out: dict = {"threshold": THRESHOLD_10Y, "fedwatch": {"available": False, "reason": UNAVAILABLE[0]["reason"]}}
    tnx = upto(yahoo.get("tnx", []), end)
    out["us10ySource"] = "Yahoo Finance ^TNX"
    if len(tnx) < 2 and fred.get("DGS10"):
        # Yahoo 를 못 받으면 FRED 일간(하루 늦음)으로 대신한다
        tnx = [(date.fromisoformat(k), v) for k, v in sorted(fred["DGS10"].items()) if k <= end.isoformat()][-260:]
        out["us10ySource"] = "FRED DGS10(하루 늦게 갱신, Yahoo 대체)"
    if len(tnx) >= 2:
        last, prev = tnx[-1], tnx[-2]
        # 마감 전 봉이면 실시간 값(5% 돌파 알림은 실시간으로 본다). 날짜 라벨 대신 '실시간 HH:MM'을 쓴다.
        live = bool(now is not None and out["us10ySource"].startswith("Yahoo") and len(final_bars(tnx, now, (16, 30))) < len(tnx))
        state = "above" if last[1] >= THRESHOLD_10Y else "below"
        streak = 0
        for _, c in reversed(tnx):
            if c >= THRESHOLD_10Y:
                streak += 1
            else:
                break
        crossed_up = crossed_down = None
        for (_, a), (day, b) in zip(tnx, tnx[1:]):
            if a < THRESHOLD_10Y <= b:
                crossed_up = day.isoformat()
            if a >= THRESHOLD_10Y > b:
                crossed_down = day.isoformat()
        out["us10y"] = {
            "asOf": last[0].isoformat(),
            "value": r2(last[1], 3),
            "prev": r2(prev[1], 3),
            "chgBp": r2((last[1] - prev[1]) * 100, 1),
            "state": state,
            "distanceBp": r2((last[1] - THRESHOLD_10Y) * 100, 1),
            "daysAbove": streak,
            "lastCrossUp": crossed_up,
            "lastCrossDown": crossed_down,
            "high52w": r2(max(c for _, c in tnx[-252:]), 3),
            "live": live,
            "liveAt": now.astimezone(KST).strftime("%H:%M") if live and now else None,
        }
        if state == "above":
            fresh = f"{last[0].month}/{last[0].day} 5%를 상향 돌파했습니다(전일 {prev[1]:.3f}%, {(last[1] - prev[1]) * 100:+.1f}bp). " if crossed_up == last[0].isoformat() else ""
            out["us10y"]["read"] = f"미국 10년물 {last[1]:.3f}%. {fresh}5%선보다 {abs(out['us10y']['distanceBp']):.1f}bp 위({streak}거래일째 5% 이상)."
        else:
            out["us10y"]["read"] = f"미국 10년물 {last[1]:.3f}%는 5%선까지 {abs(out['us10y']['distanceBp']):.1f}bp 남았습니다."
    else:
        out["us10y"] = None
    # 2년물·스프레드: 날짜가 같은 값끼리만 뺀다(10년물 12/1 − 2년물 11/30 같은 혼합 금지). 공식 재무부 par 를 우선한다.
    sources: list[tuple[str, dict[str, float], dict[str, float]]] = []
    if treasury:
        sources.append(("재무부 par 수익률", {d: v["10Y"] for d, v in treasury.items() if "10Y" in v}, {d: v["2Y"] for d, v in treasury.items() if "2Y" in v}))
    if naver and now is not None:
        n10, n2 = settled_rows(naver.get("us10y") or [], now), settled_rows(naver.get("us2y") or [], now)
        if n10 and n2:
            sources.append(("네이버 금융(미국채 마감)", {d.isoformat(): v for d, v in to_bars(n10)}, {d.isoformat(): v for d, v in to_bars(n2)}))
    if fred.get("DGS10") and fred.get("DGS2"):
        sources.append(("FRED(DGS10−DGS2)", dict(fred["DGS10"]), dict(fred["DGS2"])))
    if fred.get("DGS2"):
        ten = _iso_series(final_bars(yahoo.get("tnx", []), now, (16, 30))) if now is not None else _iso_series(yahoo.get("tnx", []))
        if ten:
            sources.append(("Yahoo 10년물−FRED 2년물", ten, dict(fred["DGS2"])))
    best = pick_spread(sources, end)
    if best:
        day = date.fromisoformat(best["asOf"])
        sp = best["bp"]
        stamp = f"{day.month}/{day.day} {best['source']}"
        shape = "장기금리가 더 높은 정상 곡선" if sp > 0 else "단기금리가 더 높은 역전 곡선"
        out["us2y"] = {"asOf": best["asOf"], "value": r2(best["two"], 3), "source": best["source"], "label": stamp}
        out["spread10s2s"] = {
            "bp": r2(sp, 0),
            "asOf": best["asOf"],
            "asOf10y": best["asOf"],
            "asOf2y": best["asOf"],
            "ten": r2(best["ten"], 3),
            "two": r2(best["two"], 3),
            "source": best["source"],
            "sameDate": True,
            "label": stamp,
            "read": f"10년물-2년물 {sp:+.0f}bp({stamp}, 같은 날짜 값끼리 계산). {shape}입니다.",
        }
        if out["us10y"] and out["us10y"]["asOf"] > best["asOf"]:
            out["spread10s2s"]["note"] = f"2년물의 같은 날짜 값이 {day.month}/{day.day}까지만 있어 스프레드는 그 날짜 기준입니다."
    else:
        out["us2y"] = None
    # 같은 날짜 값이 없을 때는 아무 것도 만들지 않는다(날짜가 다른 값끼리 빼지 않음).
    bill, eff = last_fred(fred.get("DTB3", {}), end), last_fred(fred.get("DFF", {}), end)
    if bill and eff:
        gap = (bill[1] - eff[1]) * 100
        if gap >= 15:
            note = "3개월물이 정책금리보다 높아 시장이 금리 인상을 일부 반영하는 쪽입니다."
        elif gap <= -15:
            note = "3개월물이 정책금리보다 낮아 시장이 인하를 일부 반영하는 쪽입니다."
        else:
            note = "3개월물과 정책금리가 비슷해 단기 방향성은 크지 않습니다."
        out["policyProxy"] = {
            "bill3m": bill[1],
            "billAsOf": bill[0],
            "effr": eff[1],
            "effrAsOf": eff[0],
            "gapBp": r2(gap, 0),
            "note": note + " (FedWatch 확률이 아닌 간접 지표)",
        }
    return out


def streak_of(values: list[int]) -> tuple[int, int]:
    """마지막 값의 부호 기준 연속일 수와 부호(+1 순매수, -1 순매도, 0 없음)."""
    if not values or values[-1] == 0:
        return 0, 0
    sign = 1 if values[-1] > 0 else -1
    n = 0
    for v in reversed(values):
        if v * sign > 0:
            n += 1
        else:
            break
    return n, sign


def flows_block(trends: dict[str, list[dict]], index_trend: dict, index_bars: dict, history: dict, end: date, live_day: date | None) -> dict:
    out: dict = {"stocks": {}, "market": {}}
    for code, rows in trends.items():
        rows = [r for r in rows if r["date"] <= end.isoformat()]
        if not rows:
            continue
        foreign, inst = [r["foreign"] for r in rows], [r["institution"] for r in rows]
        fs, fsign = streak_of(foreign)
        isn, isign = streak_of(inst)
        last = rows[-1]
        eok = lambda q: round(q * last["close"] / 1e8)  # noqa: E731 - 종가 환산 추정
        out["stocks"][code] = {
            "name": STOCKS[code],
            "date": last["date"],
            "close": last["close"],
            "foreign": {"qty": last["foreign"], "estEok": eok(last["foreign"]), "streak": fs, "side": fsign},
            "institution": {"qty": last["institution"], "estEok": eok(last["institution"]), "streak": isn, "side": isign},
            "individual": last["individual"],
            "foreignRatio": last["foreignRatio"],
            "foreignRatioPrev": rows[-2]["foreignRatio"] if len(rows) >= 2 else None,
            "foreign5d": sum(foreign[-5:]),
            "institution5d": sum(inst[-5:]),
            "rows": rows[-10:],
            "unit": "주(수량). 금액은 종가 기준 환산 추정(억원)",
        }
    for code, trend in index_trend.items():
        if not trend:
            continue
        bars = index_bars.get(code) or []
        chg = pct(bars[-1][1], bars[-2][1]) if len(bars) >= 2 and bars[-1][0].isoformat() == trend["date"] else None
        hist_days = sorted(d for d, v in history.items() if code in v and d < trend["date"])[-9:]
        series_f = [history[d][code]["foreign"] for d in hist_days] + [trend["foreign"]]
        series_i = [history[d][code]["institution"] for d in hist_days] + [trend["institution"]]
        fs, fsign = streak_of(series_f)
        isn, isign = streak_of(series_i)
        out["market"][code] = {
            **trend,
            "unit": "억원",
            "provisional": bool(live_day and trend["date"] == live_day.isoformat()),
            "foreignStreak": fs,
            "foreignSide": fsign,
            "institutionStreak": isn,
            "institutionSide": isign,
            "recordedDays": len(hist_days) + 1,
            "indexPct": r2(chg),
            "foreignVsIndividualOpposite": bool(trend["foreign"] * trend["individual"] < 0),
        }
    out["historyDays"] = len(history)
    return out


def load_history(store: Path | None) -> dict:
    if not store:
        return {}
    try:
        data = json.loads((store / "flows-history.json").read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_history(store: Path, history: dict) -> None:
    store.mkdir(parents=True, exist_ok=True)
    keep = dict(sorted(history.items())[-400:])
    tmp = store / f".flows-history.{os.getpid()}.tmp"
    tmp.write_text(json.dumps(keep, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(store / "flows-history.json")


def kr_session(now: datetime) -> str:
    import market_calendar

    day = now.astimezone(KST)
    if not market_calendar.is_kr_trading_day(day.date()):
        return "closed"
    minutes = day.hour * 60 + day.minute
    if minutes < 9 * 60:
        return "pre"
    if minutes < 15 * 60 + 30:
        return "open"
    return "after"



FED_MONTH_CODES = "FGHJKMNQUVXZ"
FEDWATCH_URL = "https://www.cmegroup.com/markets/interest-rates/cme-fedwatch-tool.html"


def zq_ticker(year: int, month: int) -> str:
    return f"ZQ{FED_MONTH_CODES[month - 1]}{year % 100:02d}.CBT"


def month_days(year: int, month: int) -> int:
    nxt = date(year + (month == 12), 1 if month == 12 else month + 1, 1)
    return (nxt - date(year, month, 1)).days


def fed_implied(zq: dict[str, list[tuple[date, float]]], effr: float | None, effr_asof: str | None, meeting_effective: date | None, end: date) -> dict:
    """30일 연방기금금리 선물(ZQ) 가격 → 월평균 내재금리(100−가격). 다음 FOMC 이후 내재금리와 현재 EFFR 의 차이로
    25bp 인상·인하 확률을 거칠게 추정한다. CME FedWatch 값이 아니며 단순화(한 번의 25bp 이동 가정)한 추정이다."""
    base = {"available": False, "label": "선물 기반 추정 (FedWatch 아님)", "link": FEDWATCH_URL}
    contracts = []
    for key, bars in sorted(zq.items()):
        eligible = upto(bars, end)
        if not eligible:
            continue
        day, price = eligible[-1]
        contracts.append({"month": key, "ticker": zq_ticker(int(key[:4]), int(key[5:])), "price": r2(price, 4), "impliedPct": r2(100 - price, 3), "asOf": day.isoformat()})
    if not contracts:
        return {**base, "reason": "연방기금금리 선물(ZQ) 시세를 받지 못했습니다."}
    if effr is None:
        return {**base, "contracts": contracts, "reason": "현재 실효 연방기금금리(FRED DFF)를 받지 못해 계산하지 않았습니다."}
    out = {**base, "contracts": contracts, "effr": effr, "effrAsOf": effr_asof}
    if not meeting_effective:
        return {**out, "reason": "다음 FOMC 일정을 찾지 못해 확률은 계산하지 않았습니다(내재금리만 표시)."}
    by_month = {c["month"]: c for c in contracts}
    key = f"{meeting_effective.year}-{meeting_effective.month:02d}"
    n = month_days(meeting_effective.year, meeting_effective.month)
    d_before = meeting_effective.day - 1
    d_after = n - d_before
    r_after = None
    basis = ""
    if key in by_month and d_after >= 7:
        implied = by_month[key]["impliedPct"]
        r_after = (implied * n - d_before * effr) / d_after
        basis = f"{key} 선물에서 FOMC 이전 {d_before}일은 현재 금리로 보고 이후 {d_after}일의 평균을 역산"
    else:
        nxt = date(meeting_effective.year + (meeting_effective.month == 12), 1 if meeting_effective.month == 12 else meeting_effective.month + 1, 1)
        nk = f"{nxt.year}-{nxt.month:02d}"
        if nk in by_month:
            r_after = by_month[nk]["impliedPct"]
            basis = f"{nk} 선물 내재금리를 FOMC 이후 금리로 사용"
    if r_after is None:
        return {**out, "reason": "FOMC가 속한 달의 선물 시세가 없어 확률은 계산하지 않았습니다."}
    delta_bp = (r_after - effr) * 100
    outcomes = rate_distribution(delta_bp)
    hike = sum(o["pct"] for o in outcomes if o["bp"] > 0)
    cut = sum(o["pct"] for o in outcomes if o["bp"] < 0)
    hold = sum(o["pct"] for o in outcomes if o["bp"] == 0)
    return {
        **out,
        "available": True,
        "meetingEffective": meeting_effective.isoformat(),
        "impliedAfterPct": r2(r_after, 3),
        "deltaBp": r2(delta_bp, 1),
        "expectedBp": r2(delta_bp, 0),
        "outcomes": outcomes,
        "hikeProbPct": r2(hike, 0),
        "cutProbPct": r2(cut, 0),
        "holdProbPct": r2(hold, 0),
        "basis": basis,
        "note": "25bp 단위로 인접한 두 결과의 혼합으로 나눈 단순 추정입니다(CME FedWatch 와 다를 수 있음).",
        "priceBasis": "연방기금선물은 마감된 정산 일봉만 씁니다(날짜 라벨 값은 바뀌지 않음).",
        "read": f"선물이 반영한 FOMC 이후 금리는 {r_after:.2f}%로 현재 {effr:.2f}%보다 {delta_bp:+.0f}bp입니다 → {distribution_text(outcomes)}(선물 기반 추정, FedWatch 아님).",
    }


def rate_distribution(delta_bp: float) -> list[dict]:
    """기대 변화폭(bp)을 25bp 단위의 인접한 두 결과의 혼합으로 나눈다. 예) +26.8bp → 25bp 인상 93%·50bp 인상 7%."""
    sign = 1 if delta_bp >= 0 else -1
    steps = abs(delta_bp) / 25
    lo = int(math.floor(steps))
    frac = steps - lo
    parts = [(sign * 25 * lo, 1 - frac), (sign * 25 * (lo + 1), frac)] if frac > 0 else [(sign * 25 * lo, 1.0)]
    rows = [{"bp": bp if bp else 0, "pct": int(round(w * 100))} for bp, w in parts if round(w * 100) > 0]
    if rows:
        rows[-1]["pct"] = 100 - sum(r["pct"] for r in rows[:-1])  # 합이 정확히 100 이 되게
    return sorted(rows, key=lambda r: abs(r["bp"]))


def distribution_text(outcomes: list[dict]) -> str:
    def name(bp: int) -> str:
        return "동결" if bp == 0 else f"{abs(bp)}bp {'인상' if bp > 0 else '인하'}"

    return " · ".join(f"{name(o['bp'])} 약 {o['pct']}%" for o in outcomes)


def equities_block(settled: dict[str, list[tuple[date, float]]], kr: dict, end: date, threshold: float = 0.3) -> dict:
    """위험 선호 판단에 쓰는 주식 지표: S&P 500·나스닥·SOX(미국 마감)와 코스피. 방향은 ±threshold% 이상만 센다."""
    items: dict[str, dict] = {}
    for key, name in (("spx", "S&P 500"), ("nasdaq", "나스닥"), ("sox", "필라델피아 반도체")):
        series = upto(settled.get(key, []), end)
        d1 = pct(series[-1][1], series[-2][1]) if len(series) >= 2 else None
        if d1 is not None:
            items[key] = {"name": name, "d1": r2(d1), "asOf": series[-1][0].isoformat(), "market": "us"}
    k = (kr or {}).get("KOSPI")
    if k and k.get("pct") is not None:
        items["kospi"] = {"name": "코스피", "d1": k["pct"], "asOf": k["date"], "market": "kr", "partial": bool(k.get("partial"))}
    if len(items) < 2:
        return {"available": False, "reason": "주식 지표를 2개 이상 받지 못했습니다.", "items": items}
    ups = [v for v in items.values() if v["d1"] >= threshold]
    downs = [v for v in items.values() if v["d1"] <= -threshold]
    direction = "up" if len(ups) >= 2 and not downs else "down" if len(downs) >= 2 and not ups else "mixed"
    return {"available": True, "items": items, "direction": direction, "threshold": threshold}


def kr_context(index_bars: dict[str, list[tuple[date, float]]], end: date, partial: date | None) -> dict:
    out: dict = {}
    for code, bars in index_bars.items():
        bars = upto(bars, end)
        if len(bars) < 2:
            continue
        closes = [c for _, c in bars]
        direction = 1 if closes[-1] > closes[-2] else -1 if closes[-1] < closes[-2] else 0
        n = 0
        for a, b in zip(reversed(closes[:-1]), reversed(closes[1:])):
            if direction and (b - a) * direction > 0:
                n += 1
            else:
                break
        out[code] = {
            "date": bars[-1][0].isoformat(),
            "close": r2(closes[-1]),
            "pct": r2(pct(closes[-1], closes[-2])),
            "streak": n,
            "streakDir": direction,
            "cumPct": r2(pct(closes[-1], closes[-1 - n])) if n else 0.0,
            "partial": bool(partial and bars[-1][0] == partial),
        }
    return out


def compute(raw: dict, now: datetime, history: dict | None = None, end: date | None = None, extra: dict | None = None) -> dict:
    now = now.astimezone(KST)
    end = end or now.date()
    session = kr_session(now) if end == now.date() else "closed"
    partial = end if session == "open" else None
    history = history or {}
    yahoo, kr = raw["yahoo"], raw["kr"]
    out: dict = {
        "version": VERSION,
        "generatedAt": now.isoformat(timespec="seconds"),
        "generatedMs": int(now.timestamp() * 1000),
        "date": end.isoformat(),
        "krSession": session,
        "sources": ["Yahoo Finance(마감된 일봉·연방기금선물)", "네이버 금융(KRX 일봉·투자자별 수급·원/달러 고시·유가·달러지수)", "미 재무부 par 수익률(10년물·2년물)", "FRED(3개월물·정책금리)"],
        "errors": list(raw.get("errors", [])),
        "unavailable": [dict(item) for item in UNAVAILABLE],
    }
    settled, smeta = settle(raw, now)
    out["sp200"] = sp200(upto(settled["spx"], end)) if "spx" in settled else {"available": False, "reason": "S&P 500 일봉을 받지 못했습니다."}
    out["semis"] = semis_sync(settled.get("sox", []), kr, end, partial)
    out["weekly"] = weekly_block(upto(settled.get("spx", []), end), upto(settled.get("sox", []), end), kr, end, now, partial)
    out["fxCross"] = fxcross.fx_cross(raw.get("naver") or {}, raw.get("naverLive") or {}, now)
    out["flows"] = flows_block(raw.get("trends", {}), raw.get("indexTrend", {}), raw.get("indexBars", {}), history, end, now.date() if session in ("open", "after") and end == now.date() else None)
    out["intraday"] = intraday_block(kr, end, partial)
    out["rates"] = rates_block(yahoo, raw.get("fred", {}), end, now, raw.get("naver"), raw.get("treasury"))
    out["oil"] = oil_panel(settled, end, smeta)
    out["kr"] = kr_context(raw.get("indexBars", {}), end, partial)
    out["equities"] = equities_block(settled, out["kr"], end)
    extra = extra or {}
    effr = last_fred(raw.get("fred", {}).get("DFF", {}), end)
    meeting = extra.get("meetingEffective")
    zq_final = {key: final_bars(bars, now, (17, 30)) for key, bars in raw.get("zq", {}).items()}
    out["fedImplied"] = fed_implied(zq_final, effr[1] if effr else None, effr[0] if effr else None, meeting, end)
    out["upcoming"] = extra.get("upcoming", [])
    out["framework"] = framework(out, out["upcoming"], "live" if end == now.date() else "brief")
    return out


def write_snapshot(out_dir: Path, snap: dict) -> Path:
    store = out_dir / "insights"
    store.mkdir(parents=True, exist_ok=True)
    path = store / "insights.json"
    tmp = store / f".insights.{os.getpid()}.tmp"
    tmp.write_text(json.dumps(snap, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(path)
    return path


def load_macro_events(out_dir: Path) -> list[dict]:
    """서버가 만든 macro.json(미국 지표 일정)에서 일정만 읽는다. 없으면 빈 목록."""
    for path in (out_dir / "macro" / "macro.json", out_dir / "macro.json"):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data.get("events"), list):
                return data["events"]
        except (OSError, ValueError):
            continue
    return []


def macro_extra(events: list[dict], now: datetime) -> dict:
    now_ms = now.timestamp() * 1000
    upcoming = []
    meeting_effective = None
    for ev in sorted(events, key=lambda e: e.get("releaseMs", 0)):
        if ev.get("releaseMs", 0) <= now_ms:
            continue
        when = datetime.fromtimestamp(ev["releaseMs"] / 1000, KST)
        if len(upcoming) < 3:
            upcoming.append({"when": f"{kst_label(when.date())} {when:%H:%M}", "name": ev["name"], "iso": when.isoformat()})
        if ev.get("type") == "FOMC" and meeting_effective is None:
            decision = date.fromisoformat(str(ev.get("releaseEt", ""))[:10])
            meeting_effective = decision + timedelta(days=1)
    return {"upcoming": upcoming, "meetingEffective": meeting_effective}


def run(out_dir: Path, now: datetime | None = None) -> dict:
    now = (now or datetime.now(KST)).astimezone(KST)
    store = out_dir / "insights"
    raw = collect(now.date(), store / "fred-cache.json")
    history = load_history(store)
    macro_events_list = load_macro_events(out_dir)
    snap = compute(raw, now, history, extra=macro_extra(macro_events_list, now))
    # 마감 후(15:40 이후)의 투자자별 순매수만 일별 이력으로 남긴다. 장중 값은 잠정이라 쓰지 않는다.
    session = snap["krSession"]
    if session == "after" and now.hour * 60 + now.minute >= 15 * 60 + 40:
        for code, trend in raw.get("indexTrend", {}).items():
            if trend and trend["date"] == now.date().isoformat():
                history.setdefault(trend["date"], {})[code] = {k: trend[k] for k in ("individual", "foreign", "institution")}
        save_history(store, history)
        snap["flows"]["historyDays"] = len(history)
    # 한국은행 월간 거시(ECOS). 월·분기 자료라 12시간 캐시. 실패해도 나머지 인사이트에는 영향이 없다.
    try:
        snap["bok"] = bok.load(store, now.date())
    except Exception as exc:  # noqa: BLE001
        snap["bok"] = {"available": False, "errors": [type(exc).__name__]}
    write_snapshot(out_dir, snap)
    return snap


# ───────────────────────── 마감 브리핑 '그래서 무엇이 중요한가' ─────────────────────────


# ───────────────────────── 하루 인사이트 틀(마감 브리핑·/now 공통) ─────────────────────────
# 1 변화(전일 대비 변화·임계값 돌파) · 2 괴리(지수↔수급, 장중↔종가, 미국↔한국 반도체) · 3 위험 선호(금리·달러·유가)
# 4 누가 샀나(외국인 연속·금액 vs 개인) · 5 내일 볼 것(일정 1개 + 임계값 1개, 조건문).
# 각 줄은 근거 숫자 하나와 기준 시각·지연 표시를 가진다. 자료가 없는 줄은 만들지 않고 missing 에 적는다. 매수·매도 권유는 하지 않는다.

CATEGORY_LABEL = {"change": "변화", "divergence": "괴리", "risk": "위험 선호", "flows": "누가 샀나", "watch": "내일 볼 것"}


def _item(category: str, title: str, text: str, number: str, as_of: str, tone: str = "info", key: str | None = None) -> dict:
    return {"key": key or category, "category": category, "label": CATEGORY_LABEL[category], "title": title, "text": text, "number": number, "asOf": as_of, "tone": tone}


def us_stamp(iso: str | None, live_at: str | None = None) -> str:
    """미국 시세 기준 표기. 마감 전 실시간 값이면 '미국 실시간 HH:MM', 아니면 날짜가 붙은 확정 종가."""
    if live_at:
        return f"미국 실시간 {live_at}(KST)"
    return f"미국 {short(iso)} 종가" if iso else "미국 시세"


def kr_stamp(iso: str | None, partial: bool = False) -> str:
    return f"한국 {short(iso)} {'장중 잠정' if partial else '종가'}" if iso else "한국 시세"


def change_item(snap: dict, mode: str) -> dict | None:
    u = (snap.get("rates") or {}).get("us10y")
    stamp = us_stamp(u["asOf"], u.get("liveAt") if u.get("live") else None) if u else ""
    if u and u.get("lastCrossUp") == u["asOf"]:
        return _item("change", "미국 10년물이 5%선을 넘었습니다",
                     f"전일 5% 아래였던 10년물이 {u['value']:.3f}%로 올라섰습니다. 장기금리가 5%를 웃돌면 성장주·반도체의 할인율 부담이 커져, 주식에는 부담으로 작용하기 쉽습니다.",
                     f"10년물 {u['value']:.3f}%", stamp, "risk", "change-us10y-up")
    if u and u.get("lastCrossDown") == u["asOf"]:
        return _item("change", "미국 10년물이 5% 아래로 내려왔습니다",
                     f"5% 위에 있던 10년물이 {u['value']:.3f}%로 내려왔습니다. 금리 부담이 한 단계 덜어졌다는 신호지만 한 번의 하락만으로 방향이 바뀌었다고 보긴 어렵습니다.",
                     f"10년물 {u['value']:.3f}%", stamp, "info", "change-us10y-down")
    kr = (snap.get("kr") or {}).get("KOSPI")
    if kr and kr.get("streak", 0) >= 3:
        word = "상승" if kr["streakDir"] > 0 else "하락"
        return _item("change", f"코스피가 {kr['streak']}거래일 연속 {word}했습니다",
                     f"코스피가 {kr['streak']}거래일째 {word}하고 있습니다. {'연속 상승 뒤에는 단기 과열 점검이 필요하지만 방향이 바뀐다는 보장은 아닙니다.' if kr['streakDir'] > 0 else '낙폭이 누적된 만큼 기술적 반등이 나오는지가 관심사입니다.'}",
                     f"누적 {kr['cumPct']:+.2f}%", kr_stamp(kr["date"], kr.get("partial", False)), "up" if kr["streakDir"] > 0 else "down", "change-kospi-streak")
    if u and u["state"] == "above":
        return _item("change", "미국 10년물이 5% 위를 유지했습니다",
                     f"10년물이 {u['daysAbove']}거래일째 5% 이상입니다. 높은 금리가 이어지는 한 성장주 밸류에이션에는 부담입니다.",
                     f"10년물 {u['value']:.3f}%", stamp, "risk", "change-us10y-hold")
    if kr:
        return _item("change", f"코스피가 전일 대비 {'올랐습니다' if kr['pct'] >= 0 else '내렸습니다'}",
                     f"코스피는 전일 종가 대비 {'상승' if kr['pct'] >= 0 else '하락'}했습니다. 지수 방향은 이어서 보는 수급과 함께 읽어야 합니다.",
                     f"코스피 {kr['pct']:+.2f}%", kr_stamp(kr["date"], kr.get("partial", False)), "up" if kr["pct"] >= 0 else "down", "change-kospi")
    return None


def divergence_item(snap: dict, mode: str) -> dict | None:
    cands: list[tuple[float, dict]] = []
    for code, item in (snap.get("intraday", {}).get("items") or {}).items():
        last = item["latest"]
        if mode == "brief" and last["date"] != snap["date"]:
            continue
        stamp = kr_stamp(last["date"], item.get("partial", False))
        if last["flag"] == "profit_taking":
            cands.append((90, _item("divergence", f"{item['name']}, 장중 고점에서 크게 밀렸습니다",
                f"{item['name']}는 장중 {last['highPct']:+.2f}%까지 올랐지만 {'현재 ' if item.get('partial') else ''}{last['closePct']:+.2f}%에 머물렀습니다. 고점에서 차익실현 물량이 나온 흔적이며, 다음 거래일 고가({won(last['high'])}) 재돌파 여부가 확인 지점입니다.",
                f"고가 대비 되돌림 {last['giveBackPp']:.2f}%p", stamp, "risk", f"div-giveback-{code}")))
        elif last["flag"] == "fade":
            cands.append((70, _item("divergence", f"{item['name']}, 장중 상승분을 일부 반납했습니다",
                f"{item['name']}는 장중 {last['highPct']:+.2f}%까지 올랐다가 {'현재 ' if item.get('partial') else ''}{last['closePct']:+.2f}%로 내려왔습니다. 상승 탄력이 장 후반에 약해졌다는 뜻으로 읽을 수 있습니다.",
                f"고가 대비 되돌림 {last['giveBackPp']:.2f}%p", stamp, "info", f"div-fade-{code}")))
        elif last["flag"] == "rebound":
            cands.append((70, _item("divergence", f"{item['name']}, 장중 급락 뒤 되돌렸습니다",
                f"{item['name']}는 장중 {last['lowPct']:+.2f}%까지 밀렸다가 {last['closePct']:+.2f}%로 회복했습니다. 낮은 가격에서 매수세가 받쳤다는 신호입니다.",
                f"저가 대비 반등 {last['bouncePp']:.2f}%p", stamp, "up", f"div-rebound-{code}")))
    sm = snap.get("semis") or {}
    if sm.get("available") and sm.get("verdict") in ("diverge", "partial"):
        reacted = [s for s in sm["stocks"].values() if s["latest"] and s["latest"]["soxDate"] == sm["soxDate"] and (mode == "live" or s["latest"]["krDate"] == snap["date"])]
        if reacted:
            names = "·".join(s["name"] for s in reacted)
            cands.append((80 if sm["verdict"] == "diverge" else 65, _item("divergence", "미국 반도체와 한국 반도체가 엇갈렸습니다",
                f"미국 반도체지수(SOX)가 {'오른' if sm['soxPct'] > 0 else '내린'} 날 {names}의 반응은 {'반대였' if sm['verdict'] == 'diverge' else '한 종목에만 나타났'}습니다. 최근 상관이 낮아 미국 반도체 움직임이 곧바로 한국 반도체로 이어지지는 않는 날입니다.",
                f"SOX {sm['soxPct']:+.2f}%", f"{us_stamp(sm['soxDate'])} → {kr_stamp(reacted[0]['latest']['krDate'], sm.get('krPartial', False))}", "info", "div-semis")))
    kr = snap.get("kr") or {}
    if kr.get("KOSPI") and kr.get("KOSDAQ") and abs(kr["KOSPI"]["pct"] - kr["KOSDAQ"]["pct"]) >= 1.5:
        a, b = kr["KOSPI"], kr["KOSDAQ"]
        lead, lag = ("코스피", "코스닥") if a["pct"] > b["pct"] else ("코스닥", "코스피")
        cands.append((60, _item("divergence", f"{josa(lead, '과/와')} {josa(lag, '이/가')} 엇갈렸습니다",
            f"{josa(lead, '이/가')} {lag}보다 크게 움직였습니다. 대형주 쏠림이라 지수만으로 중소형주 체감을 판단하면 어긋날 수 있습니다.",
            f"격차 {abs(a['pct'] - b['pct']):.2f}%p", kr_stamp(a["date"], a.get("partial", False)), "info", "div-market")))
    # 지수 ↔ 수급: 코스피 방향과 외국인 순매매가 반대
    mk = (snap.get("flows", {}).get("market") or {}).get("KOSPI")
    k = kr.get("KOSPI")
    if mk and k and abs(k["pct"]) >= 0.3 and mk["foreign"] * k["pct"] < 0 and abs(mk["foreign"]) >= 1000:
        cands.append((75, _item("divergence", "지수와 외국인 수급이 반대로 움직였습니다",
            f"코스피는 {'오른' if k['pct'] > 0 else '내린'} 날 외국인은 {'순매도' if mk['foreign'] < 0 else '순매수'}였습니다. 지수 방향을 외국인이 아닌 다른 주체가 이끌고 있다는 뜻이라 지속성은 더 확인이 필요합니다.",
            f"외국인 {fmt_eok(mk['foreign'])}", f"한국 {short(mk['date'])} {'장중 잠정' if mk.get('provisional') else '마감'}", "info", "div-flow")))
    if not cands:
        return None
    return max(cands, key=lambda c: c[0])[1]


def _eq_text(eq: dict) -> tuple[str, str]:
    """(주식 요약 문구, 기준 표기). 지표마다 자기 날짜를 붙인다."""
    bits = []
    for key in ("spx", "nasdaq", "sox", "kospi"):
        it = (eq.get("items") or {}).get(key)
        if it:
            bits.append(f"{it['name']} {it['d1']:+.2f}%")
    stamps = []
    us = [it for it in (eq.get("items") or {}).values() if it["market"] == "us"]
    if us:
        stamps.append(us_stamp(us[0]["asOf"]))
    kospi = (eq.get("items") or {}).get("kospi")
    if kospi:
        stamps.append(kr_stamp(kospi["asOf"], kospi.get("partial", False)).replace("한국 ", "코스피 ", 1))
    return ", ".join(bits), " · ".join(stamps)


def risk_item(snap: dict, mode: str) -> dict | None:
    """금리·달러·유가(매크로)와 주식(S&P·나스닥·SOX·코스피)을 함께 읽는다. 둘이 같은 방향일 때만 선호/회피로 말하고,
    엇갈리면 '혼조'라고 쓴다. 주식 지표가 부족하면 제목에 '금리·달러·유가 기준'을 명시한다."""
    oil = snap.get("oil") or {}
    moves = (oil.get("moves") or {}) if oil.get("available") else {}
    parts: list[tuple[str, float, str, float, int]] = []  # (이름, 변화, 단위, 임계값, 방향)
    spec = [("tnx", "금리", "bp", 2.0), ("dxy", "달러", "pct", 0.1), ("wti", "유가", "pct", 0.5)]
    asof = None
    for key, name, unit, thr in spec:
        m = moves.get(key)
        if not m or m.get("d1") is None:
            continue
        asof = asof or m["asOf"]
        v = m["d1"]
        direction = 1 if v >= thr else -1 if v <= -thr else 0
        parts.append((name, v, unit, thr, direction))
    if len(parts) < 2:
        return None
    ups = [p for p in parts if p[4] > 0]
    downs = [p for p in parts if p[4] < 0]
    top = max(parts, key=lambda p: abs(p[1]) / p[3])
    label = {"금리": "미국 10년물", "달러": "달러지수", "유가": "WTI"}[top[0]]
    top_num = f"{label} {top[1]:+.1f}bp" if top[2] == "bp" else f"{label} {top[1]:+.2f}%"
    names = lambda ps: "·".join(p[0] for p in ps)  # noqa: E731
    macro = "off" if len(ups) == len(parts) else "on" if len(downs) == len(parts) else "mixed"
    detail = ", ".join(t for t in ((f"{names(ups)} 상승" if ups else ""), (f"{names(downs)} 하락" if downs else "")) if t)

    basis = "·".join({"금리": "미국 10년물", "달러": "달러지수", "유가": "WTI"}[p[0]] for p in parts)
    scope = "·".join(p[0] for p in parts) if len(parts) < 3 else "금리·달러·유가"

    def clause(end: str) -> str:
        """금리·달러·유가 절. end: '고'(연결) · '지만' · '.'(문장 끝)."""
        if macro == "off":
            return {"고": f"{scope}가 모두 올랐고", "지만": f"{scope}가 모두 올랐지만", ".": f"{scope}가 모두 올랐습니다."}[end]
        if macro == "on":
            return {"고": f"{scope}가 모두 내렸고", "지만": f"{scope}가 모두 내렸지만", ".": f"{scope}가 모두 내렸습니다."}[end]
        if not detail:
            return {"고": f"{scope}는 모두 보합권이고", "지만": f"{scope}는 모두 보합권이었지만", ".": f"{scope}는 모두 보합권입니다."}[end]
        return {"고": f"{scope}는 {detail}으로 엇갈리고", "지만": f"{scope}는 {detail}으로 엇갈렸지만", ".": f"{scope}는 {detail}으로 엇갈렸습니다."}[end]

    stamp = us_stamp(asof)
    eq = snap.get("equities") or {}
    if not eq.get("available"):
        prefix = "금리·달러·유가 기준으로는 "
        if macro == "off":
            return _item("risk", f"{prefix}위험 회피 쪽입니다", f"{clause('.')[:-1]}({basis} 기준). 이렇게 함께 오르면 주식 같은 위험자산에는 부담이고 원화도 약해지기 쉬운 조합입니다. 주식 지표는 받지 못해 반영하지 못했습니다.", top_num, stamp, "risk", "risk-off")
        if macro == "on":
            return _item("risk", f"{prefix}위험 선호 쪽입니다", f"{clause('.')[:-1]}({basis} 기준). 이렇게 함께 내리면 위험자산에 우호적인 조합입니다. 주식 지표는 받지 못해 반영하지 못했습니다.", top_num, stamp, "up", "risk-on")
        return _item("risk", f"{prefix}위험 선호는 혼조입니다", f"{clause('.')} 한쪽으로 쏠리지 않았습니다. 주식 지표는 받지 못해 반영하지 못했습니다.", top_num, stamp, "info", "risk-mixed")
    eq_dir = eq["direction"]
    eq_text, eq_stamp = _eq_text(eq)
    stamp = (eq_stamp if stamp in eq_stamp else f"{stamp} · {eq_stamp}") if eq_stamp else stamp
    if macro == "off" and eq_dir == "down":
        return _item("risk", "위험 회피 쪽입니다", f"{clause('고')} 주식도 내렸습니다({eq_text}). 금리·달러·유가가 함께 오르면 위험자산에 부담이고 원화도 약해지기 쉬운 조합이라 주식 약세와 같은 방향입니다.", top_num, stamp, "risk", "risk-off")
    if macro == "on" and eq_dir == "up":
        return _item("risk", "위험 선호 쪽입니다", f"{clause('고')} 주식도 올랐습니다({eq_text}). 금리·달러·유가가 함께 내리면 위험자산에 우호적인 조합이라 주식 강세와 같은 방향입니다.", top_num, stamp, "up", "risk-on")
    eq_phrase = {"up": "주식은 올랐지만", "down": "주식은 내렸지만", "mixed": "주식은 엇갈렸지만"}[eq_dir]
    if macro == "off":
        tail = (
            "금리·달러·유가의 부담을 주식이 아직 이겨내는 모양새라, 이 부담이 이어질 때도 버티는지가 관건입니다."
            if eq_dir == "up"
            else "금리·달러·유가의 부담이 주식 전반에는 아직 뚜렷하게 번지지 않았습니다."
        )
        text = f"{eq_phrase}({eq_text}) {clause('고')} 위험자산에 부담인 조합입니다({basis} 기준). {tail}"
    elif macro == "on":
        eq_phrase = {"up": "주식은 올랐고", "down": "주식은 내렸고", "mixed": "주식은 엇갈렸고"}[eq_dir]
        text = f"{clause('지만')} 주식은 {'내렸습니다' if eq_dir == 'down' else '엇갈렸습니다'}({eq_text}). 위험자산에 우호적인 조합인데 신호가 일치하지 않아, 주식 쪽 개별 재료가 더 컸을 수 있습니다."
    else:
        eq_phrase = {"up": "주식은 올랐고", "down": "주식은 내렸고", "mixed": "주식은 엇갈렸고"}[eq_dir]
        text = f"{eq_phrase}({eq_text}) {clause('.')} 한쪽으로 쏠리지 않아, 시장 전체 방향보다 종목별 재료가 더 중요한 날입니다."
    return _item("risk", "위험 선호는 혼조입니다", text, top_num, stamp, "info", "risk-mixed")


def flows_item(snap: dict, mode: str) -> dict | None:
    stocks = (snap.get("flows") or {}).get("stocks") or {}
    rows = [f for f in stocks.values() if (mode == "live" or f["date"] == snap["date"])]
    if not rows:
        return None
    best = max(rows, key=lambda f: abs(f["foreign"]["estEok"]))
    fr, ins = best["foreign"], best["institution"]
    if fr["qty"] == 0:
        return None
    buy = fr["qty"] > 0
    streak = f"{fr['streak']}일 연속 " if fr["streak"] >= 2 else ""
    opp = []
    if best["individual"] * fr["qty"] < 0:
        opp.append("개인")
    if ins["qty"] * fr["qty"] < 0:
        opp.append("기관")
    side_word = "순매도" if buy else "순매수"
    who = (f"{'·'.join(opp)}은 반대로 {side_word}했습니다." if opp else "개인·기관도 같은 방향이었습니다.")
    ins_t = f" 기관은 {ins['streak']}일 연속 {'순매수' if ins['qty'] > 0 else '순매도'} 중입니다." if ins["streak"] >= 5 else ""
    extra = []
    for other in rows:
        if other is best:
            continue
        bits = []
        if other["foreign"]["streak"] >= 4:
            bits.append(f"외국인 {other['foreign']['streak']}일 연속 {'순매수' if other['foreign']['qty'] > 0 else '순매도'}")
        if other["institution"]["streak"] >= 5:
            bits.append(f"기관 {other['institution']['streak']}일 연속 {'순매수' if other['institution']['qty'] > 0 else '순매도'}")
        if bits:
            extra.append(f"{josa(other['name'], '은/는')} {', '.join(bits)}입니다.")
    ins_t += (" " + " ".join(extra)) if extra else ""
    so_what = (
        "외국인이 가격을 받치는 구도라 이 흐름이 이어지는지가 상승 지속성의 단서입니다."
        if buy
        else "외국인 매도가 이어지면 주가에 부담이 되므로 매도가 멈추는지가 단서입니다."
    )
    return _item(
        "flows",
        f"{best['name']}, 외국인이 {streak}{'순매수' if buy else '순매도'}했습니다",
        f"외국인이 {best['name']}{'를' if not has_batchim(best['name']) else '을'} {streak}{'순매수' if buy else '순매도'}했습니다. {who}{ins_t} {so_what}",
        f"외국인 약 {abs(fr['estEok']):,}억원(종가 환산)",
        f"한국 {short(best['date'])} 확정(네이버 금융)",
        "up" if buy else "down",
        "flows",
    )


def watch_item(snap: dict, upcoming: list[dict]) -> dict | None:
    if not upcoming:
        return None
    ev = upcoming[0]
    u = (snap.get("rates") or {}).get("us10y")
    if u:
        text = (
            f"가장 가까운 일정은 {ev['when']} {ev['name']}입니다. 발표 뒤에도 10년물이 5%를 웃돌면 금리 부담이 이어지는 것이고, 5% 아래로 내려오면 부담이 덜어지는 신호로 읽을 수 있습니다."
            if u["state"] == "above"
            else f"가장 가까운 일정은 {ev['when']} {ev['name']}입니다. 발표 결과로 10년물이 5%를 넘어서면 금리 부담이 커지는 것이고, 5% 아래에 머물면 부담이 제한적이라고 읽을 수 있습니다."
        )
        return _item("watch", f"{josa(ev['name'], '과/와')} 10년물 5%", text, f"10년물 {u['value']:.3f}%", f"{us_stamp(u['asOf'], u.get('liveAt') if u.get('live') else None)} · 일정은 한국시간", "info", "watch")
    return _item("watch", f"{ev['name']}", f"가장 가까운 일정은 {ev['when']} {ev['name']}입니다. 결과가 예상과 다르면 금리·환율을 거쳐 반도체 가격에 반영되기 쉽습니다.", f"{ev['when']}", "일정은 한국시간", "info", "watch")


def framework(snap: dict, upcoming: list[dict], mode: str = "brief") -> dict:
    """5개 범주에서 각 1줄. 자료가 없는 범주는 건너뛰고 missing 에 이유를 남긴다."""
    makers = [
        ("change", "전일 대비 변화", lambda: change_item(snap, mode)),
        ("divergence", "괴리(뚜렷한 괴리가 없거나 자료 없음)", lambda: divergence_item(snap, mode)),
        ("risk", "위험 선호(금리·달러·유가 중 2개 이상 필요)", lambda: risk_item(snap, mode)),
        ("flows", "외국인·개인 수급(해당 날짜 자료 필요)", lambda: flows_item(snap, mode)),
        ("watch", "다음 일정", lambda: watch_item(snap, upcoming)),
    ]
    items, missing = [], []
    for _cat, label, make in makers:
        try:
            item = make()
        except Exception as exc:  # noqa: BLE001
            log(f"인사이트 {label} 계산 실패: {exc}")
            item = None
        if item:
            items.append(item)
        else:
            missing.append(label)
    return {"items": items, "missing": missing}


def kst_label(day: date) -> str:
    return f"{day.month}/{day.day}({WEEKDAYS[day.weekday()]})"


def short(iso: str) -> str:
    d = date.fromisoformat(iso)
    return f"{d.month}/{d.day}"


def upcoming_events(target: date, releases: dict, limit_days: int = 5) -> list[dict]:
    """target 다음 날부터 5일 안의 미국 발표(BLS 일정 + ISM 규칙). KST 라벨."""
    import macro_events

    events: list[tuple[datetime, str]] = []
    start, end = target + timedelta(days=1), target + timedelta(days=limit_days)
    for item in releases.get("items", []) if releases.get("ok") else []:
        d = date.fromisoformat(item["date"])
        hh, mm = (int(x) for x in item["time"].split(":"))
        when = datetime(d.year, d.month, d.day, hh, mm, tzinfo=ET).astimezone(KST)
        if start <= when.date() <= end:
            events.append((when, item["name"]))
    try:
        for ev in macro_events.ism_events(start - timedelta(days=1), end):
            d = ev["date"]
            when = datetime(d.year, d.month, d.day, 10, 0, tzinfo=ET).astimezone(KST)
            if start <= when.date() <= end:
                events.append((when, macro_events.TYPES[ev["type"]]["name"]))
    except Exception as exc:  # noqa: BLE001
        log(f"ISM 일정 계산 실패: {exc}")
    events.sort(key=lambda e: e[0])
    return [{"when": f"{kst_label(w.date())} {w:%H:%M}", "name": n, "iso": w.isoformat()} for w, n in events]


US_YAHOO_KEYS = ("spx", "sox", "nasdaq", "wti", "brent", "dxy", "tnx")
US_NAVER_KEYS = ("wti", "brent", "dxy", "us10y", "us2y")


def us_session_limit(target: date) -> date:
    """브리핑 날짜 D 에 넣는 미국 세션의 마지막 날짜(포함). 고정 규칙: 그 브리핑을 원래 만드는 시각(D 16:30 KST)에 이미 끝난 미국 세션 = D 의 전날까지.
    D 의 미국 세션은 한국 시각 D 밤에 열리므로(D 16:30 KST 에는 아직 시작 전) 브리핑에 넣지 않는다.
    다시 만드는 시각이 D 밤이든 D+1 아침이든 내용이 달라지지 않게 하는 것이 목적이다(2026-12-03 00:39 에 12/2 브리핑을 다시 만들어 미국 정규장 장중값이 들어갔다)."""
    return target - timedelta(days=1)


def cap_us_sessions(raw: dict, target: date) -> dict:
    """원자료에서 미국 세션 값(지수·유가·달러지수·금리·연방기금선물)을 us_session_limit(target) 이전 날짜까지만 남긴 사본.
    한국 자료(코스피·종목·수급)와 하나은행 원/달러 고시는 그대로 둔다(날짜 D 까지는 확정 자료를 쓴다)."""
    limit = us_session_limit(target)
    out = dict(raw)
    out["yahoo"] = {k: ([b for b in v if b[0] <= limit] if k in US_YAHOO_KEYS else v) for k, v in raw.get("yahoo", {}).items()}
    out["zq"] = {k: [b for b in v if b[0] <= limit] for k, v in raw.get("zq", {}).items()}
    out["naver"] = {k: ([r for r in v if r["date"] <= limit] if k in US_NAVER_KEYS else v) for k, v in raw.get("naver", {}).items()}
    out["treasury"] = {d: v for d, v in raw.get("treasury", {}).items() if d <= limit.isoformat()}
    out["fred"] = {k: ({d: x for d, x in v.items() if d <= limit.isoformat()} if k in ("DGS2", "DGS10", "DTB3") else v) for k, v in raw.get("fred", {}).items()}
    return out


def brief_insights(target: date, quotes: dict[str, dict], releases: dict, raw: dict | None = None) -> dict:
    """마감 브리핑용. 하루 인사이트 틀(5범주)에서 자료가 있는 줄만 돌려준다.
    브리핑 본문(quotes)과 같은 기준의 숫자만 쓴다: 미국은 us_session_limit(target) 이전의 마감된 일봉만(실시간 /api/insights 값이나 장중 봉 금지)."""
    raw = cap_us_sessions(raw or collect(target), target)
    snap = compute(raw, datetime.now(KST), {}, end=target)
    result = framework(snap, upcoming_events(target, releases), "brief")
    result["snapshotDate"] = target.isoformat()
    # 인사이트가 쓴 한국 종목 기준일 종가(스냅샷의 같은 일봉 행). 재확인(verify_close)이 홈 타일·기술적 분석과 같은지 본다.
    result["krClose"] = {
        code: {"date": rows[-1]["date"].isoformat() if hasattr(rows[-1]["date"], "isoformat") else str(rows[-1]["date"]), "close": rows[-1]["close"]}
        for code, rows in (raw.get("kr") or {}).items()
        if rows
    }
    result["errors"] = raw.get("errors", [])
    for note in result["errors"]:
        log(f"브리핑 자료 오류: {note}")
    return result


def insight_lines(result: dict) -> list[str]:
    """post.md 에 붙일 '그래서 무엇이 중요한가' 섹션(맨 끝). 줄마다 근거 숫자 하나와 기준 시각."""
    items = result.get("items", [])
    lines = ["## 그래서 무엇이 중요한가", ""]
    if not items:
        return lines + ["이번 생성에서는 인사이트를 계산할 자료를 충분히 받지 못했습니다. 비워 둡니다.", ""]
    for index, item in enumerate(items, 1):
        lines.append(f"{index}. **[{item['label']}] {item['title']}** — {item['text']}")
        lines.append(f"   - 근거: {item['number']} · 기준 {item['asOf']}")
    if result.get("missing"):
        lines += ["", f"이번 판에서 만들지 못한 줄(자료 없음·해당 없음): {', '.join(result['missing'])}. 없는 값은 지어내지 않았습니다."]
    lines += ["", "인사이트는 위 숫자에서 규칙으로 계산한 해석이며 예측이나 매매 권유가 아닙니다. 미국 시세는 직전 미국 장 종가, 한국 수급은 네이버 금융 확정치 기준이라 시점이 다를 수 있습니다.", ""]
    return lines


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="인사이트 스냅샷 생성")
    parser.add_argument("--out", required=True, help="데이터 폴더(/data). {out}/insights/insights.json 을 씁니다.")
    args = parser.parse_args(argv)
    try:
        snap = run(Path(args.out))
    except Exception:  # noqa: BLE001
        traceback.print_exc()
        return 1
    print(json.dumps({"ok": True, "generatedAt": snap["generatedAt"], "errors": snap["errors"]}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
