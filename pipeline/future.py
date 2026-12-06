#!/usr/bin/env python3
"""'미래' 인사이트: 다가오는 이벤트별 과거 반응 통계와 현재 변동성 기반 상·하방 확률.

``{out}/{YYYY-MM-DD}/future.json`` 을 씁니다. 숫자는 모두 다음에서만 나옵니다.

- 시세: Yahoo Finance 일봉 종가 (yfinance, 분할 반영·배당 미반영)
- 일정: BLS 연도별 발표 일정 페이지(과거 포함), Fed FOMC 회의 일정 페이지
- 경제 지표값: FRED 공개 CSV (물가·고용·정책금리)
- Fed 문구·점도표: federalreserve.gov

만들어 낸 숫자는 없습니다. 못 받은 항목은 ``unavailable`` 에 이유와 함께 적고 비워 둡니다.
확률은 모두 '과거 통계 기반 추정'이며 표본 수(n)와 산출 방법을 같이 적습니다.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
import time
import traceback
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
import market_calendar
from curl_cffi import requests as cffi_requests

KST = ZoneInfo("Asia/Seoul")
ET = ZoneInfo("America/New_York")
HISTORY_START = date(2015, 12, 1)
FIRST_EVENT_DATE = date(2016, 1, 1)
WEEKDAYS = ["월", "화", "수", "목", "금", "토", "일"]

DISCLAIMER = (
    "투자 권유가 아닙니다. 아래 확률과 통계는 과거 시세를 기준으로 한 추정치이며 미래 수익을 보장하지 않습니다. "
    "표본 수가 적으면 우연일 수 있고, 발표 내용이 예상과 다르면 결과는 달라집니다."
)

# id, yahoo ticker, 이름, 지역(반응 시점 규칙), 종류
ASSETS = [
    ("KS11", "^KS11", "코스피", "KR", "index"),
    ("KQ11", "^KQ11", "코스닥", "KR", "index"),
    ("005930", "005930.KS", "삼성전자", "KR", "stock"),
    ("000660", "000660.KS", "SK하이닉스", "KR", "stock"),
    ("006400", "006400.KS", "삼성SDI", "KR", "stock"),
    ("373220", "373220.KS", "LG에너지솔루션", "KR", "stock"),
    ("003670", "003670.KS", "포스코퓨처엠", "KR", "stock"),
    ("105560", "105560.KS", "KB금융", "KR", "stock"),
    ("055550", "055550.KS", "신한지주", "KR", "stock"),
    ("005380", "005380.KS", "현대차", "KR", "stock"),
    ("035420", "035420.KS", "NAVER", "KR", "stock"),
    ("035720", "035720.KS", "카카오", "KR", "stock"),
    ("GSPC", "^GSPC", "S&P 500", "US", "index"),
    ("IXIC", "^IXIC", "나스닥", "US", "index"),
    ("SOX", "^SOX", "필라델피아 반도체", "US", "index"),
    ("KRW", "KRW=X", "원/달러", "FX", "fx"),
]
ASSET_BY_ID = {a[0]: a for a in ASSETS}
SECTORS = {
    "반도체": ["005930", "000660"],
    "2차전지": ["006400", "373220", "003670"],
    "금융": ["105560", "055550"],
    "자동차·수출": ["005380"],
    "플랫폼·성장": ["035420", "035720"],
}
# 확률 표에서 보여 줄 기준 변동폭(%)  (1일, 5일)
THRESHOLDS = {"index": (1.0, 3.0), "stock": (2.0, 5.0), "fx": (0.5, 1.0), "sector": (2.0, 5.0)}

EVENT_TYPES = {
    "FOMC": {
        "name": "FOMC 금리 결정",
        "importance": "높음",
        "timeET": "14:00",
        "strongLabel": "금리 인상 결정",
        "weakLabel": "금리 인하 결정",
        "groupNote": "결정 내용으로 나눔: 인상 / 동결 / 인하 (FRED 연방기금 목표 상단 DFEDTARU 변화 기준). 시장 예상 대비 놀라움(서프라이즈)은 반영하지 못합니다.",
        "why": "정책금리와 향후 경로 힌트가 한꺼번에 나오는 가장 큰 이벤트입니다. 금리 기대가 바뀌면 달러·장기금리·성장주 할인율이 같이 움직입니다.",
    },
    "CPI": {
        "name": "미국 소비자물가지수(CPI)",
        "importance": "높음",
        "timeET": "08:30",
        "strongLabel": "물가 상승률이 직전보다 확대",
        "weakLabel": "물가 상승률이 직전보다 둔화",
        "groupNote": "직전 발표 대비 전년 동월 상승률이 확대됐는지 둔화됐는지로 나눔(FRED CPIAUCSL, 소수 첫째 자리 비교). 시장 예상치는 쓰지 못했습니다.",
        "why": "물가가 높게 나오면 금리 인하 기대가 줄고, 낮게 나오면 늘어납니다. 발표 시각이 한국시간 밤이라 한국 시장은 다음 거래일에 반응합니다.",
    },
    "PPI": {
        "name": "미국 생산자물가지수(PPI)",
        "importance": "보통",
        "timeET": "08:30",
        "strongLabel": "물가 상승률이 직전보다 확대",
        "weakLabel": "물가 상승률이 직전보다 둔화",
        "groupNote": "직전 발표 대비 전년 동월 상승률이 확대됐는지 둔화됐는지로 나눔(FRED PPIFIS).",
        "why": "기업이 받는 가격의 변화로 소비자물가의 앞 단계 신호로 읽히지만 시장 영향은 CPI보다 작은 편입니다.",
    },
    "EMP": {
        "name": "미국 고용보고서",
        "importance": "높음",
        "timeET": "08:30",
        "strongLabel": "고용 증가폭이 직전보다 확대",
        "weakLabel": "고용 증가폭이 직전보다 축소",
        "groupNote": "직전 발표 대비 비농업 고용 증가폭이 확대됐는지 축소됐는지로 나눔(FRED PAYEMS 월간 증감). 시장 예상치는 쓰지 못했습니다.",
        "why": "고용이 강하면 경기 낙관과 금리 부담이 같이 오고, 약하면 경기 우려와 금리 인하 기대가 같이 옵니다. 같은 결과도 그때 시장이 무엇을 걱정하는지에 따라 해석이 갈립니다.",
    },
}

# 일반적인 전달 경로(가설). 숫자가 아니라 경제 논리이며, 화면에서 '과거 데이터 결과'와 나란히 보여 줍니다.
SCENARIOS = {
    "반도체": {
        "strong": ("down", "금리 부담이 커지면 성장·고밸류 업종의 할인율이 올라가고, 외국인 수급이 약해질 수 있습니다."),
        "weak": ("up", "금리 인하 기대가 커지면 성장주에 우호적입니다. 다만 경기 침체 우려로 읽히면 반대로 움직일 수 있습니다."),
    },
    "2차전지": {
        "strong": ("down", "장기 투자 비중이 커 금리에 민감한 업종이라 금리 상승 기대에 부담을 받기 쉽습니다."),
        "weak": ("up", "금리 하락 기대는 자금 조달 비용과 할인율 측면에서 우호적입니다."),
    },
    "금융": {
        "strong": ("mixed", "금리 상승은 순이자마진에는 우호적일 수 있지만 증시 전체가 약해지면 같이 흔들립니다."),
        "weak": ("mixed", "금리 하락은 마진에 부담이지만 증시 안도 랠리의 수혜를 같이 받을 수 있습니다."),
    },
    "자동차·수출": {
        "strong": ("mixed", "환율 민감 업종: 달러 강세·원화 약세는 수출 기업의 원화 환산 실적에 우호적이지만 외국인 매도 압력이 부담입니다."),
        "weak": ("mixed", "환율 민감 업종: 원화 강세는 환산 이익에는 부담이지만 위험 선호가 살아나면 지수와 함께 오를 수 있습니다."),
    },
    "플랫폼·성장": {
        "strong": ("down", "미래 이익의 현재가치를 깎는 금리 상승 기대에 민감합니다."),
        "weak": ("up", "금리 인하 기대 확대 때 상대적으로 큰 반응을 보이는 편입니다."),
    },
    "원/달러 환율": {
        "strong": ("up", "미국 금리가 더 오래 높을 것이라는 기대는 달러 강세, 즉 원/달러 상승 압력입니다."),
        "weak": ("down", "금리 인하 기대가 커지면 달러가 약해져 원/달러 하락 압력이 됩니다."),
    },
}


CACHE_DIR = Path(__file__).parent / "cache"


def load_cache(name: str):
    """저장해 둔 예비 자료. 사이트가 막혀(서버 IP 차단 등) 실시간으로 못 받을 때만 쓴다."""
    try:
        return json.loads((CACHE_DIR / name).read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return None


def log(message: str) -> None:
    print(message, file=sys.stderr, flush=True)


def fnum(value: float, digits: int = 2) -> float:
    return round(float(value), digits)


def norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def http_get(url: str, timeout: int = 40, tries: int = 3) -> str:
    last: Exception | None = None
    for attempt in range(tries):
        try:
            response = cffi_requests.get(url, impersonate="chrome", timeout=timeout)
            response.raise_for_status()
            return response.text
        except Exception as exc:  # noqa: BLE001
            last = exc
            time.sleep(1.5 * (attempt + 1))
    raise last if last else RuntimeError(url)


def strip_tags(html: str) -> str:
    text = re.sub(r"<[^>]+>", " ", html)
    text = text.replace("&nbsp;", " ").replace("&#160;", " ").replace("&amp;", "&")
    return re.sub(r"\s+", " ", text).strip()


# ---------------------------------------------------------------- 일정
MONTHS = {m: i for i, m in enumerate(
    ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"], 1)}
BLS_KINDS = {"Employment Situation": "EMP", "Consumer Price Index": "CPI", "Producer Price Index": "PPI"}


def parse_bls_year(year: int) -> list[dict]:
    html = http_get(f"https://www.bls.gov/schedule/{year}/home.htm")
    events = []
    for row in re.findall(r"<tr.*?</tr>", html, re.S):
        text = strip_tags(row)
        m = re.match(
            r"^\w+, (\w+) (\d{1,2}), (\d{4}) (\d{1,2}:\d{2}) (AM|PM) (Employment Situation|Consumer Price Index|Producer Price Index) for (\w+) (\d{4})$",
            text,
        )
        if not m:
            continue
        month, day, yr, hhmm, ampm, name, ref_month, ref_year = m.groups()
        if month not in MONTHS or ref_month not in MONTHS:
            continue
        hour, minute = (int(x) for x in hhmm.split(":"))
        if ampm == "PM" and hour != 12:
            hour += 12
        events.append(
            {
                "type": BLS_KINDS[name],
                "date": date(int(yr), MONTHS[month], int(day)),
                "time": f"{hour:02d}:{minute:02d}",
                "ref": f"{int(ref_year)}-{MONTHS[ref_month]:02d}",
            }
        )
    return events


def parse_fomc() -> list[dict]:
    """FOMC 결정일(회의 마지막 날). 최근은 달력 페이지, 그 전은 연도별 과거 페이지."""
    events: list[dict] = []
    cal = http_get("https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm")
    text = strip_tags(cal)
    heads = [(m.start(), int(m.group(1))) for m in re.finditer(r"(\d{4}) FOMC Meetings", text)]
    for idx, (pos, year) in enumerate(heads):
        end = heads[idx + 1][0] if idx + 1 < len(heads) else len(text)
        seg = text[pos:end]
        note = seg.find("Note:")
        if note >= 0:
            seg = seg[:note]
        for m in re.finditer(
            r"\b(January|February|March|April|May|June|July|August|September|October|November|December)(?:/(January|February|March|April|May|June|July|August|September|October|November|December))?\s+(\d{1,2})(?:-(\d{1,2}))?(\*?)(?![\d,])",
            seg,
        ):
            m1, m2, d1, d2, star = m.groups()
            if re.search(r"Released\s*$", seg[max(0, m.start() - 12) : m.start()]):
                continue
            last_day = int(d2) if d2 else int(d1)
            month = MONTHS[m2] if m2 else MONTHS[m1]
            try:
                events.append({"type": "FOMC", "date": date(year, month, last_day), "time": "14:00", "ref": "", "sep": bool(star)})
            except ValueError:
                continue
    have_years = {e["date"].year for e in events}
    for year in range(2016, min(have_years) if have_years else 2021):
        try:
            hist = strip_tags(http_get(f"https://www.federalreserve.gov/monetarypolicy/fomchistorical{year}.htm"))
        except Exception as exc:  # noqa: BLE001
            log(f"FOMC {year} 과거 페이지 실패: {exc}")
            continue
        for m in re.finditer(r"(January|February|March|April|May|June|July|August|September|October|November|December)(?:/(January|February|March|April|May|June|July|August|September|October|November|December))? (\d{1,2})(?:-(\d{1,2}))? Meeting - %d" % year, hist):
            m1, m2, d1, d2 = m.groups()
            month = MONTHS[m2] if m2 else MONTHS[m1]
            last_day = int(d2) if d2 else int(d1)
            try:
                events.append({"type": "FOMC", "date": date(year, month, last_day), "time": "14:00", "ref": "", "sep": False})
            except ValueError:
                pass
    uniq = {(e["type"], e["date"]): e for e in events}
    return sorted(uniq.values(), key=lambda e: e["date"])


# ---------------------------------------------------------------- 시세
def download_prices(end: date) -> dict[str, pd.Series]:
    import yfinance as yf

    tickers = [a[1] for a in ASSETS] + ["^IRX", "^TNX"]
    frame = yf.download(
        tickers,
        start=HISTORY_START.isoformat(),
        end=(end + timedelta(days=1)).isoformat(),
        auto_adjust=False,
        progress=False,
        threads=False,
        group_by="ticker",
    )
    if frame is None or frame.empty:
        raise RuntimeError("Yahoo Finance에서 시세를 받지 못했습니다.")
    closes: dict[str, pd.Series] = {}
    for ticker in tickers:
        try:
            series = frame[ticker]["Close"].dropna()
        except Exception:  # noqa: BLE001
            continue
        if series.empty:
            continue
        series.index = pd.DatetimeIndex(series.index).tz_localize(None).normalize()
        series = series[series.index.date <= end].astype(float)
        # 장이 아직 안 끝났을 때의 미완성 일봉은 제외한다(한국 15:45 KST, 그 밖은 미국 16:15 ET 기준).
        kr = ticker.endswith((".KS", ".KQ")) or ticker in ("^KS11", "^KQ11")
        now_local = datetime.now(KST if kr else ET)
        cutoff = (15, 45) if kr else (16, 15)
        if series.index[-1].date() == now_local.date() and (now_local.hour, now_local.minute) < cutoff:
            series = series.iloc[:-1]
        closes[ticker] = series
    return closes


def daily_returns_pct(close: pd.Series) -> pd.Series:
    return (close.pct_change() * 100.0).dropna()


# ---------------------------------------------------------------- 이벤트 반응
def reaction(returns: pd.Series, region: str, event_day: date) -> float | None:
    """이벤트 발표 직후 첫 반응 거래일의 수익률(%).

    미국·환율: 발표일(미국 날짜) 당일 종가 대비 전일 종가.
    한국: 발표 시각이 한국 장 마감 뒤이므로 미국 발표일 '다음' 첫 한국 거래일의 수익률.
    """
    index = returns.index
    ts = pd.Timestamp(event_day)
    if region == "KR":
        pos = index.searchsorted(ts, side="right")
        if pos >= len(index):
            return None
        if (index[pos] - ts).days > 6:
            return None
        return float(returns.iloc[pos])
    if ts in index:
        return float(returns.loc[ts])
    return None


def wilson(up: int, n: int, z: float = 1.96) -> tuple[float, float]:
    if n == 0:
        return (0.0, 0.0)
    p = up / n
    denom = 1 + z * z / n
    center = (p + z * z / (2 * n)) / denom
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom
    return (max(0.0, center - half), min(1.0, center + half))


def describe(values: list[float], baseline_abs: float | None) -> dict | None:
    arr = np.array([v for v in values if v is not None and np.isfinite(v)], dtype=float)
    n = int(arr.size)
    if n == 0:
        return None
    up = int((arr > 0).sum())
    lo, hi = wilson(up, n)
    mean_abs = float(np.abs(arr).mean())
    out = {
        "n": n,
        "up": up,
        "down": int((arr < 0).sum()),
        "upRatio": fnum(up / n * 100, 1),
        "upCi95": [fnum(lo * 100, 1), fnum(hi * 100, 1)],
        "mean": fnum(arr.mean()),
        "median": fnum(np.median(arr)),
        "std": fnum(arr.std(ddof=1)) if n > 1 else None,
        "meanAbs": fnum(mean_abs),
        "p10": fnum(np.percentile(arr, 10)) if n >= 5 else None,
        "p90": fnum(np.percentile(arr, 90)) if n >= 5 else None,
        "best": fnum(arr.max()),
        "worst": fnum(arr.min()),
    }
    if baseline_abs:
        out["absVsNormal"] = fnum(mean_abs / baseline_abs, 2)
    return out


def fred_frame(series_id: str) -> pd.DataFrame:
    from generate import fred_series

    return fred_series(series_id)


def month_value(frame: pd.DataFrame, series_id: str, ym: str) -> float | None:
    ts = pd.Timestamp(f"{ym}-01")
    row = frame[frame["observation_date"] == ts]
    if row.empty:
        return None
    return float(row[series_id].iloc[0])


def yoy_at(frame: pd.DataFrame, series_id: str, ym: str) -> float | None:
    cur = month_value(frame, series_id, ym)
    prev_ym = f"{int(ym[:4]) - 1}-{ym[5:]}"
    old = month_value(frame, series_id, prev_ym)
    if cur is None or old is None or old == 0:
        return None
    return round((cur / old - 1) * 100, 1)


def shift_month(ym: str, delta: int) -> str:
    y, m = int(ym[:4]), int(ym[5:])
    total = y * 12 + (m - 1) + delta
    return f"{total // 12}-{total % 12 + 1:02d}"


def signal_for(event: dict, frames: dict[str, pd.DataFrame]) -> str | None:
    t = event["type"]
    if t in ("CPI", "PPI"):
        sid = "CPIAUCSL" if t == "CPI" else "PPIFIS"
        frame = frames.get(sid)
        if frame is None:
            return None
        cur, prev = yoy_at(frame, sid, event["ref"]), yoy_at(frame, sid, shift_month(event["ref"], -1))
        if cur is None or prev is None or cur == prev:
            return None
        return "strong" if cur > prev else "weak"
    if t == "EMP":
        frame = frames.get("PAYEMS")
        if frame is None:
            return None
        a = month_value(frame, "PAYEMS", event["ref"])
        b = month_value(frame, "PAYEMS", shift_month(event["ref"], -1))
        c = month_value(frame, "PAYEMS", shift_month(event["ref"], -2))
        if a is None or b is None or c is None:
            return None
        cur, prev = a - b, b - c
        if cur == prev:
            return None
        return "strong" if cur > prev else "weak"
    if t == "FOMC":
        frame = frames.get("DFEDTARU")
        if frame is None:
            return None
        d = pd.Timestamp(event["date"])
        before = frame[frame["observation_date"] <= d - pd.Timedelta(days=1)]
        after = frame[frame["observation_date"] >= d + pd.Timedelta(days=1)]
        if before.empty or after.empty:
            return None
        delta = float(after["DFEDTARU"].iloc[0]) - float(before["DFEDTARU"].iloc[-1])
        return "strong" if delta > 0.01 else "weak" if delta < -0.01 else "hold"
    return None


GROUP_LABELS = {
    "FOMC": {"strong": "금리 인상", "hold": "금리 동결", "weak": "금리 인하"},
    "CPI": {"strong": "물가 상승률 확대", "weak": "물가 상승률 둔화"},
    "PPI": {"strong": "물가 상승률 확대", "weak": "물가 상승률 둔화"},
    "EMP": {"strong": "고용 증가폭 확대", "weak": "고용 증가폭 축소"},
}


def event_study(
    events: list[dict],
    returns: dict[str, pd.Series],
    frames: dict[str, pd.DataFrame],
) -> dict:
    """이벤트 종류별로, 자산·섹터별 반응 수익률 분포를 전체와 조건별(발표 결과 방향)로 계산."""
    out: dict[str, dict] = {}
    # 평소 하루 평균 절대 변동(기준선): 분석 구간 전체 일간 수익률
    base: dict[str, float] = {}
    for a in ASSETS:
        r = returns.get(a[0])
        if r is not None and len(r):
            base[a[0]] = float(r[r.index >= pd.Timestamp(FIRST_EVENT_DATE)].abs().mean())
    sector_series: dict[str, pd.Series] = {}
    for name, members in SECTORS.items():
        frame = pd.concat([returns[m] for m in members if m in returns], axis=1)
        sector_series[name] = frame.mean(axis=1, skipna=True)
        base["sector:" + name] = float(sector_series[name][sector_series[name].index >= pd.Timestamp(FIRST_EVENT_DATE)].abs().mean())

    for etype in EVENT_TYPES:
        evs = [e for e in events if e["type"] == etype and FIRST_EVENT_DATE <= e["date"]]
        rows = []
        for e in evs:
            rec: dict[str, float | None] = {}
            for a in ASSETS:
                r = returns.get(a[0])
                rec[a[0]] = reaction(r, a[3], e["date"]) if r is not None else None
            for name, members in SECTORS.items():
                vals = [rec[m] for m in members if rec.get(m) is not None]
                rec["sector:" + name] = float(np.mean(vals)) if vals else None
            rows.append((e, rec, signal_for(e, frames)))
        keys = [a[0] for a in ASSETS] + ["sector:" + s for s in SECTORS]
        used = [(e, rec, sig) for e, rec, sig in rows if any(v is not None for v in rec.values())]
        past = [(e, rec, sig) for e, rec, sig in used if e["date"] <= date.today()]
        block: dict = {
            "events": len(past),
            "period": [past[0][0]["date"].isoformat(), past[-1][0]["date"].isoformat()] if past else None,
            "all": {k: describe([rec[k] for _e, rec, _s in past], base.get(k)) for k in keys},
            "groups": {},
        }
        labels = GROUP_LABELS[etype]
        for sig, label in labels.items():
            subset = [x for x in past if x[2] == sig]
            block["groups"][sig] = {
                "label": label,
                "events": len(subset),
                "stats": {k: describe([rec[k] for _e, rec, _s in subset], base.get(k)) for k in keys},
            }
        out[etype] = block
    return out


# ---------------------------------------------------------------- 변동성 기반 확률
def ewma_sigma(logret: np.ndarray, lam: float = 0.94, burn: int = 30) -> tuple[np.ndarray, float]:
    var = float(np.var(logret[:burn])) if len(logret) > burn else float(np.var(logret))
    sig = np.empty(len(logret))
    for i, x in enumerate(logret):
        sig[i] = math.sqrt(var)
        var = lam * var + (1 - lam) * x * x
    return sig, math.sqrt(var)


def vol_probabilities(logret: pd.Series, kind: str, rng: np.random.Generator, sims: int = 20000) -> dict | None:
    r = logret.dropna().iloc[-756:]
    if len(r) < 250:
        return None
    values = r.to_numpy(dtype=float)
    sig, sigma_next = ewma_sigma(values)
    z = (values / sig)[30:]
    z = z - z.mean()  # 과거 평균 추세(드리프트)는 불확실하므로 제거한 0 드리프트 가정
    a1, a5 = THRESHOLDS[kind]
    out: dict = {
        "nObs": int(len(r)),
        "periodStart": r.index[0].date().isoformat(),
        "periodEnd": r.index[-1].date().isoformat(),
        "sigmaDailyPct": fnum(sigma_next * 100, 2),
        "sigmaAnnualPct": fnum(sigma_next * math.sqrt(252) * 100, 1),
        "sigmaMedianDailyPct": fnum(float(np.median(sig[250:] if len(sig) > 300 else sig)) * 100, 2),
        "simulations": sims,
    }
    for h, a in ((1, a1), (5, a5)):
        draws = rng.choice(z, size=(sims, h), replace=True)
        cum = (sigma_next * draws).sum(axis=1)
        pct = np.expm1(cum) * 100
        sigma_h = sigma_next * math.sqrt(h)
        # 비교용: 과거 겹치는 h일 구간의 실제 빈도(최근 3년)
        roll = pd.Series(values).rolling(h).sum().dropna().to_numpy()
        emp_up = float((roll > 0).mean() * 100)
        emp_hi = float((roll >= math.log1p(a / 100)).mean() * 100)
        emp_lo = float((roll <= math.log1p(-a / 100)).mean() * 100)
        out[f"h{h}"] = {
            "days": h,
            "threshold": a,
            "mc": {
                "up": fnum((pct > 0).mean() * 100, 1),
                "above": fnum((pct >= a).mean() * 100, 1),
                "below": fnum((pct <= -a).mean() * 100, 1),
                "p05": fnum(np.percentile(pct, 5)),
                "p25": fnum(np.percentile(pct, 25)),
                "p50": fnum(np.percentile(pct, 50)),
                "p75": fnum(np.percentile(pct, 75)),
                "p95": fnum(np.percentile(pct, 95)),
            },
            "normal": {
                "above": fnum((1 - norm_cdf(math.log1p(a / 100) / sigma_h)) * 100, 1),
                "below": fnum(norm_cdf(math.log1p(-a / 100) / sigma_h) * 100, 1),
            },
            "historical": {
                "windows": int(len(roll)),
                "up": fnum(emp_up, 1),
                "above": fnum(emp_hi, 1),
                "below": fnum(emp_lo, 1),
            },
        }
    return out


# ---------------------------------------------------------------- Fed
def fed_context(frames: dict[str, pd.DataFrame], closes: dict[str, pd.Series], events: list[dict], asof: date) -> dict:
    ctx: dict = {}
    unavailable: list[dict] = []
    fomc = [e for e in events if e["type"] == "FOMC"]
    past = [e for e in fomc if e["date"] <= asof]
    nxt = [e for e in fomc if e["date"] > asof]
    if nxt:
        d = nxt[0]["date"]
        et = datetime(d.year, d.month, d.day, 14, 0, tzinfo=ET).astimezone(KST)
        ctx["nextMeeting"] = {
            "decisionDateET": d.isoformat(),
            "decisionKST": et.isoformat(timespec="minutes"),
            "withProjections": bool(nxt[0].get("sep")),
        }
    up = frames.get("DFEDTARU")
    lo = frames.get("DFEDTARL")
    if up is not None and lo is not None:
        ctx["targetRange"] = {
            "low": float(lo["DFEDTARL"].iloc[-1]),
            "high": float(up["DFEDTARU"].iloc[-1]),
            "asOf": up["observation_date"].iloc[-1].date().isoformat(),
            "source": "FRED DFEDTARL/DFEDTARU",
        }
    dff = frames.get("DFF")
    effr = float(dff["DFF"].iloc[-1]) if dff is not None else None
    if effr is not None:
        ctx["effectiveRate"] = {"value": effr, "asOf": dff["observation_date"].iloc[-1].date().isoformat(), "source": "FRED DFF"}
    # 최근 회의 성명(원문 인용)
    try:
        cal = http_get("https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm")
        dates = sorted(set(re.findall(r"/newsevents/pressreleases/monetary(\d{8})a\.htm", cal)))
        dates = [d for d in dates if d <= asof.strftime("%Y%m%d")]
        if dates:
            d = dates[-1]
            url = f"https://www.federalreserve.gov/newsevents/pressreleases/monetary{d}a.htm"
            text = strip_tags(http_get(url))
            m = re.search(r"The Committee decided to [^.]*\.", text)
            vote = re.search(r"approved the following statement for release by a (\d+ – \d+) vote", text)
            dissent = re.search(r"Voting against the monetary policy action (?:was|were) .*?(?<![ ][A-Z])\.(?=\s+[A-Z]|\s*$)", text)
            lines = []
            if m:
                lines.append(m.group(0))
            ctx["lastStatement"] = {
                "date": f"{d[:4]}-{d[4:6]}-{d[6:]}",
                "url": url,
                "decisionSentence": m.group(0) if m else None,
                "vote": vote.group(1) if vote else None,
                "dissent": dissent.group(0).strip() if dissent else None,
                "source": "federalreserve.gov FOMC statement",
            }
        else:
            unavailable.append({"item": "최근 FOMC 성명", "reason": "성명 링크를 찾지 못했습니다."})
        sep_dates = sorted(set(re.findall(r"fomcprojtabl(\d{8})\.htm", cal)))
        sep_dates = [d for d in sep_dates if d <= asof.strftime("%Y%m%d")]
        if sep_dates:
            d = sep_dates[-1]
            url = f"https://www.federalreserve.gov/monetarypolicy/fomcprojtabl{d}.htm"
            html = http_get(url)
            rows = {}
            for row in re.findall(r"<tr.*?</tr>", html, re.S):
                cells = [strip_tags(x) for x in re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", row, re.S)]
                if cells and cells[0] in ("Federal funds rate", "PCE inflation", "Unemployment rate", "Change in real GDP") and cells[0] not in rows:
                    nums = [c for c in cells[1:6]]
                    rows[cells[0]] = nums
            if "Federal funds rate" in rows:
                years = ["2026", "2027", "2028", "2029", "장기"]
                ctx["projections"] = {
                    "meeting": f"{d[:4]}-{d[4:6]}-{d[6:]}",
                    "url": url,
                    "medianFedFunds": dict(zip(years, rows["Federal funds rate"])),
                    "medianPceInflation": dict(zip(years, rows.get("PCE inflation", []))),
                    "medianUnemployment": dict(zip(years, rows.get("Unemployment rate", []))),
                    "note": "FOMC 위원 전망치의 중앙값(점도표 요약). 시장 예상이 아니라 위원들의 전망입니다.",
                    "source": "federalreserve.gov Summary of Economic Projections",
                }
        else:
            unavailable.append({"item": "FOMC 경제전망(점도표) 요약", "reason": "전망 표를 찾지 못했습니다."})
    except Exception as exc:  # noqa: BLE001
        log(f"Fed 페이지 읽기 실패: {exc}")
        unavailable.append({"item": "Fed 성명·경제전망", "reason": f"federalreserve.gov를 읽지 못했습니다({type(exc).__name__})."})
    # 시장이 반영한 단기 금리 수준(추정): 3개월물 국채 수익률 vs 실효금리
    irx = closes.get("^IRX")
    tnx = closes.get("^TNX")
    if irx is not None and effr is not None:
        bill = float(irx.iloc[-1])
        ctx["marketRates"] = {
            "bill3m": fnum(bill, 3),
            "effectiveRate": effr,
            "spreadBp": fnum((bill - effr) * 100, 1),
            "asOf": irx.index[-1].date().isoformat(),
            "note": "3개월 국채 수익률이 실효금리보다 낮으면 단기 인하 기대, 높으면 인상 기대가 일부 반영됐다는 대략의 신호입니다. CME FedWatch 같은 선물 기반 확률은 아닙니다.",
            "source": "Yahoo Finance ^IRX, FRED DFF",
        }
        if tnx is not None:
            ctx["marketRates"]["tenYear"] = fnum(float(tnx.iloc[-1]), 3)
            ctx["marketRates"]["curve10y3mBp"] = fnum((float(tnx.iloc[-1]) - bill) * 100, 1)
    unavailable.append({"item": "시장 기대 금리 확률(CME FedWatch)", "reason": "무료로 안정적으로 받을 수 있는 공개 데이터가 없어 비워 둡니다."})
    unavailable.append({"item": "경제지표 시장 예상치(컨센서스)", "reason": "무료 공개 출처가 없어 '예상 상회/하회' 대신 직전 대비 방향으로만 나눴습니다."})
    ctx["unavailable"] = unavailable
    return ctx


# ---------------------------------------------------------------- 조립
def kst_text(dt: datetime) -> str:
    return f"{dt.month}/{dt.day}({WEEKDAYS[dt.weekday()]}) {dt:%H:%M}"


def reaction_day(kst: datetime) -> date:
    """발표 시각(KST)에 대해 한국 시장이 처음 반응하는 거래일."""
    if kst.hour < 9 and market_calendar.is_kr_trading_day(kst.date()):
        return kst.date()
    return market_calendar.next_kr_trading_day(kst.date())


FUTURE_VERSION = 2  # 값이 바뀌면 서버가 시작할 때 future.json 을 다시 만든다


def build_future(asof: date, out_dir: Path) -> dict:
    closes = download_prices(asof)
    returns: dict[str, pd.Series] = {}
    logrets: dict[str, pd.Series] = {}
    for a in ASSETS:
        series = closes.get(a[1])
        if series is None or len(series) < 300:
            log(f"{a[1]} 시세 부족, 건너뜁니다.")
            continue
        returns[a[0]] = daily_returns_pct(series)
        logrets[a[0]] = np.log(series / series.shift(1)).dropna()

    log("일정을 가져옵니다(BLS·FOMC).")
    events: list[dict] = []
    errors: list[str] = []
    for year in range(2016, asof.year + 2):
        try:
            events += parse_bls_year(year)
        except Exception as exc:  # noqa: BLE001
            errors.append(f"BLS {year}: {type(exc).__name__}")
            log(f"BLS {year} 일정 실패: {exc}")
    try:
        events += parse_fomc()
    except Exception as exc:  # noqa: BLE001
        errors.append(f"FOMC: {type(exc).__name__}")
        log(f"FOMC 일정 실패: {exc}")
    cached_events = load_cache("events.json") or []
    live_years = {(e["type"] == "FOMC", e["date"].year) for e in events}
    used_cache = 0
    for row in cached_events:
        d = date.fromisoformat(row["date"])
        if ((row["type"] == "FOMC"), d.year) not in live_years:
            events.append({"type": row["type"], "date": d, "time": row.get("time", "08:30"), "ref": row.get("ref", ""), "sep": row.get("sep", False)})
            used_cache += 1
    if used_cache:
        errors.append(f"일정 {used_cache}건은 저장된 예비 자료")
    events.sort(key=lambda e: e["date"])

    frames: dict[str, pd.DataFrame] = {}
    for sid in ("CPIAUCSL", "PPIFIS", "PAYEMS", "DFEDTARU", "DFEDTARL", "DFF"):
        try:
            frames[sid] = fred_frame(sid)
        except Exception as exc:  # noqa: BLE001
            errors.append(f"FRED {sid}: {type(exc).__name__}")
            log(f"FRED {sid} 실패: {exc}")

    log("이벤트 반응 통계를 계산합니다.")
    study = event_study(events, returns, frames)

    # 다가오는 이벤트(기준일 이후 ~60일)
    upcoming = []
    horizon = asof + timedelta(days=60)
    for e in events:
        if not (asof < e["date"] <= horizon):
            continue
        meta = EVENT_TYPES[e["type"]]
        hh, mm = (int(x) for x in e["time"].split(":"))
        et = datetime(e["date"].year, e["date"].month, e["date"].day, hh, mm, tzinfo=ET)
        kst = et.astimezone(KST)
        # 발표는 한국시간으로 이미 하루가 지났을 수 있으므로 '발표 시각(KST) 다음 한국 거래일'
        # (FOMC처럼 새벽에 나오면 같은 날 정규장 개장 9시 전이므로 그날 장이 첫 반응)
        react = reaction_day(kst)
        skipped = []
        probe = kst.date()
        while probe < react:
            reason = market_calendar.kr_holiday(probe)
            if reason and reason != "주말":
                skipped.append(f"{probe.month}/{probe.day} {reason}")
            probe += timedelta(days=1)
        upcoming.append(
            {
                "id": f"{e['type']}-{e['date'].isoformat()}",
                "type": e["type"],
                "name": meta["name"],
                "importance": meta["importance"],
                "dateET": e["date"].isoformat(),
                "timeET": e["time"],
                "kst": kst.isoformat(timespec="minutes"),
                "kstText": kst_text(kst),
                "reaction": f"한국 시장은 {react.month}/{react.day}({WEEKDAYS[react.weekday()]}) 장에서 처음 반응"
                + (f" · 그 사이 휴장: {', '.join(skipped)}" if skipped else "")
                + ".",
                "reactionDate": react.isoformat(),
                "ref": e["ref"] or None,
                "withProjections": bool(e.get("sep")),
            }
        )

    # 변동성 기반 확률
    rng = np.random.default_rng(int(asof.strftime("%Y%m%d")))
    vol_rows = []
    for a in ASSETS:
        lr = logrets.get(a[0])
        if lr is None:
            continue
        prob = vol_probabilities(lr, a[4], rng)
        if prob:
            vol_rows.append({"id": a[0], "name": a[2], "kind": a[4], "close": fnum(float(closes[a[1]].iloc[-1]), 2), "closeDate": closes[a[1]].index[-1].date().isoformat(), **prob})
    for name, members in SECTORS.items():
        parts = [logrets[m] for m in members if m in logrets]
        if not parts:
            continue
        basket = pd.concat(parts, axis=1).mean(axis=1, skipna=True)
        prob = vol_probabilities(basket, "sector", rng)
        if prob:
            vol_rows.append({"id": "sector:" + name, "name": f"{name} 섹터", "kind": "sector", "members": [ASSET_BY_ID[m][2] for m in members], **prob})

    fed = fed_context(frames, closes, events, asof)
    fed_cached = load_cache("fed.json")
    if fed_cached:
        for key in ("lastStatement", "projections"):
            if key not in fed and key in fed_cached:
                fed[key] = {**fed_cached[key], "cached": True}
                fed.setdefault("unavailable", []).append({"item": f"Fed {key}", "reason": "federalreserve.gov를 읽지 못해 저장된 예비 자료를 보여 줍니다."})

    # 최근 발표 맥락(직전 결과 방향) — 다음 발표를 읽을 때 참고
    recent: dict[str, dict] = {}
    for etype in ("CPI", "PPI", "EMP", "FOMC"):
        last = [e for e in events if e["type"] == etype and e["date"] <= asof]
        if not last:
            continue
        e = last[-1]
        sig = signal_for(e, frames)
        recent[etype] = {
            "date": e["date"].isoformat(),
            "ref": e["ref"] or None,
            "signal": sig,
            "label": GROUP_LABELS[etype].get(sig) if sig else None,
        }
        if etype in ("CPI", "PPI") and e["ref"]:
            sid = "CPIAUCSL" if etype == "CPI" else "PPIFIS"
            if sid in frames:
                recent[etype]["yoy"] = yoy_at(frames[sid], sid, e["ref"])
                recent[etype]["yoyPrev"] = yoy_at(frames[sid], sid, shift_month(e["ref"], -1))

    unavailable = list(fed.pop("unavailable", []))
    if errors:
        unavailable.append({"item": "일부 데이터 수집 실패", "reason": ", ".join(errors)})
    present_sectors = {s: any(m in returns for m in ms) for s, ms in SECTORS.items()}
    for s, ok in present_sectors.items():
        if not ok:
            unavailable.append({"item": f"{s} 섹터 통계", "reason": "시세를 받지 못했습니다."})

    scenarios = {
        s: {"strong": {"dir": v["strong"][0], "why": v["strong"][1]}, "weak": {"dir": v["weak"][0], "why": v["weak"][1]}}
        for s, v in SCENARIOS.items()
    }
    result = {
        "version": FUTURE_VERSION,
        "asOf": asof.isoformat(),
        "generatedAt": datetime.now(KST).isoformat(timespec="seconds"),
        "disclaimer": DISCLAIMER,
        "eventTypes": {k: {kk: vv for kk, vv in v.items()} for k, v in EVENT_TYPES.items()},
        "upcoming": upcoming,
        "study": study,
        "recent": recent,
        "scenarios": scenarios,
        "universe": [{"id": a[0], "name": a[2], "region": a[3], "kind": a[4]} for a in ASSETS if a[0] in returns],
        "sectors": {s: [ASSET_BY_ID[m][2] for m in ms] for s, ms in SECTORS.items()},
        "volatility": vol_rows,
        "fed": fed,
        "method": {
            "event": (
                "이벤트 반응 = 발표 직후 첫 거래일 종가 수익률. 미국·환율은 발표일 당일, 한국은 발표일 다음 첫 거래일. "
                f"{FIRST_EVENT_DATE.year}년 이후 발표일 전부(BLS 연도별 일정, Fed 회의 일정). 상승 비율의 95% 구간은 Wilson 방식. "
                "'평소 대비 변동폭'은 이벤트 반응의 평균 절대 수익률을 같은 기간 평소 하루 평균 절대 수익률로 나눈 값입니다."
            ),
            "volatility": (
                "최근 약 3년(최대 756거래일) 로그수익률로 EWMA(λ=0.94) 변동성을 구하고, 표준화 잔차를 20,000번 복원추출해 1일·5일 수익률 분포를 만든 필터링 과거 시뮬레이션입니다. "
                "평균 추세는 불확실해 0으로 두었습니다. 비교용으로 정규분포 근사와, 같은 기간 실제 구간 빈도(상승 추세가 그대로 반영됨)를 함께 보여 줍니다."
            ),
            "groups": "이벤트 결과를 직전 대비 방향으로 나눈 조건부 통계는 FRED의 현재(수정 반영) 값을 쓰므로 발표 당시 값과 다를 수 있습니다.",
        },
        "limits": [
            "표본이 적은 항목(n<20)은 우연일 수 있어 '참고용'으로 표시합니다.",
            "시장 예상치 대비 서프라이즈는 반영하지 못했습니다. 같은 결과도 예상에 따라 시장 반응이 반대일 수 있습니다.",
            "변동성 모형은 갑작스러운 충격(이벤트 갭)을 평소 분포 안에서만 반영합니다. 이벤트 당일의 실제 변동은 더 클 수 있습니다.",
            "휴장일은 pipeline/market_holidays.json(2024~2027, 2027년은 거래소 공지 전 예상) 기준입니다. 임시 휴장은 반영되지 않을 수 있습니다.",
        ],
        "unavailable": unavailable,
        "sources": ["Yahoo Finance(yfinance)", "FRED", "BLS 발표 일정", "federalreserve.gov"],
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "future.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    result["_events"] = events
    return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="'미래' 인사이트(future.json)를 생성합니다.")
    parser.add_argument("--date", required=True, help="기준일 YYYY-MM-DD (그날 종가까지 사용, 그 이후 일정이 '다가오는 이벤트').")
    parser.add_argument("--out", required=True, help="날짜 폴더의 상위 디렉터리.")
    parser.add_argument("--write-cache", action="store_true", help="이번에 받은 일정·Fed 자료를 pipeline/cache 에 예비 자료로 저장.")
    args = parser.parse_args(argv)
    asof = date.fromisoformat(args.date)
    try:
        result = build_future(asof, Path(args.out) / asof.isoformat())
    except Exception as exc:  # noqa: BLE001
        log(traceback.format_exc())
        print(json.dumps({"ok": False, "reason": "error", "message": str(exc)}, ensure_ascii=False))
        return 1
    if args.write_cache:
        CACHE_DIR.mkdir(exist_ok=True)
        rows = [{"type": e["type"], "date": e["date"].isoformat(), "time": e["time"], "ref": e["ref"], "sep": bool(e.get("sep"))} for e in result.get("_events", [])]
        (CACHE_DIR / "events.json").write_text(json.dumps(rows, ensure_ascii=False) + "\n", encoding="utf-8")
        fed = result["fed"]
        keep = {k: fed[k] for k in ("lastStatement", "projections") if k in fed and not fed[k].get("cached")}
        (CACHE_DIR / "fed.json").write_text(json.dumps(keep, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(json.dumps({"ok": True, "date": asof.isoformat(), "upcoming": len(result["upcoming"])}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
