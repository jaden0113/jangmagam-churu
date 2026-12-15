#!/usr/bin/env python3
"""Build one trading day's market brief from public market data.

Writes, under ``{out}/{YYYY-MM-DD}/``:

- ``01_kospi_kosdaq.png``
- ``02_samsung_skhynix.png``
- ``03_us_fx_yield.png``
- ``04_daily_table.png``
- ``post.md``
- ``data.json``

Prices come from Yahoo Finance (unadjusted closes); Korean stocks use Naver Finance (KRX trades) when
available, because Yahoo's daily bar can miss the closing auction. Policy rates, CPI, and PPI
come from FRED. The BLS news-release calendar comes from the official ICS feed.
Nothing in this file invents a market number when a source is missing.
"""

from __future__ import annotations

import argparse
import fcntl
import io
import json
import sys
import traceback
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from zoneinfo import ZoneInfo

import matplotlib

matplotlib.use("Agg")

import matplotlib.dates as mdates
import matplotlib.pyplot as plt
import pandas as pd
import requests
import insights
import naver_prices
import technical
from curl_cffi import requests as cffi_requests
from matplotlib import font_manager
from PIL import Image, ImageDraw, ImageFont

KST = ZoneInfo("Asia/Seoul")
ROOT = Path(__file__).resolve().parent
FONT_CACHE = ROOT / ".font-cache"

UP = "#D92B2B"
DOWN = "#1C64D4"
FLAT = "#495057"
INK = "#1A1D21"
MUTED = "#868E96"
GRID = "#E6E8EB"
HEADER_BG = "#1B2430"
ROW_ALT = "#F4F6F8"
LINE = "#DEE2E6"

ASSETS = [
    {
        "id": "KS11",
        "ticker": "^KS11",
        "name": "코스피",
        "kind": "index",
        "decimals": 2,
        "change_decimals": 2,
        "color": "#2F6FED",
        "ylabel": "지수",
    },
    {
        "id": "KQ11",
        "ticker": "^KQ11",
        "name": "코스닥",
        "kind": "index",
        "decimals": 2,
        "change_decimals": 2,
        "color": "#0B8A7A",
        "ylabel": "지수",
    },
    {
        "id": "005930",
        "ticker": "005930.KS",
        "name": "삼성전자",
        "kind": "krw",
        "decimals": 0,
        "change_decimals": 0,
        "color": "#2F6FED",
        "ylabel": "종가(원)",
    },
    {
        "id": "000660",
        "ticker": "000660.KS",
        "name": "SK하이닉스",
        "kind": "krw",
        "decimals": 0,
        "change_decimals": 0,
        "color": "#E8590C",
        "ylabel": "종가(원)",
    },
    {
        "id": "KRW",
        "ticker": "KRW=X",
        "name": "원/달러 환율",
        "kind": "fx",
        "decimals": 2,
        "change_decimals": 2,
        "color": "#E8590C",
        "ylabel": "원/달러",
    },
    {
        "id": "GSPC",
        "ticker": "^GSPC",
        "name": "S&P 500",
        "kind": "index",
        "decimals": 2,
        "change_decimals": 2,
        "color": "#2F6FED",
        "ylabel": "지수",
    },
    {
        "id": "IXIC",
        "ticker": "^IXIC",
        "name": "나스닥",
        "kind": "index",
        "decimals": 2,
        "change_decimals": 2,
        "color": "#7048E8",
        "ylabel": "지수",
    },
    {
        "id": "SOX",
        "ticker": "^SOX",
        "name": "필라델피아 반도체(SOX)",
        "kind": "index",
        "decimals": 2,
        "change_decimals": 2,
        "color": "#0B8A7A",
        "ylabel": "지수",
    },
    {
        "id": "TNX",
        "ticker": "^TNX",
        "name": "미국 10년물 금리",
        "kind": "yield",
        "decimals": 3,
        "change_decimals": 1,
        "color": "#495057",
        "ylabel": "수익률(%)",
    },
]

ASSET_BY_ID = {item["id"]: item for item in ASSETS}
WEEKDAYS = ["월요일", "화요일", "수요일", "목요일", "금요일", "토요일", "일요일"]
HASHTAGS = [
    "코스피",
    "코스닥",
    "삼성전자",
    "SK하이닉스",
    "증시마감",
    "미국증시",
    "환율",
    "반도체",
    "장마감츄르",
]
DISCLAIMER = (
    "본 글은 공개된 시장 데이터를 날짜별로 정리한 기록입니다. "
    "특정 상품의 매수·매도를 권유하지 않으며, 투자 판단과 그 결과는 투자자 본인에게 있습니다. "
    "시세는 지연되거나 정정될 수 있습니다."
)
BLS_ICS = "https://www.bls.gov/schedule/news_release/bls.ics"
RELEASE_LABELS = {
    "Consumer Price Index": "소비자물가지수(CPI)",
    "Producer Price Index": "생산자물가지수(PPI)",
    "Employment Situation": "고용보고서",
}
# 한국 종목 종가를 어디서 받았는지(generate()가 채운다). 푸터와 본문 문구가 실제 출처와 어긋나지 않게 한다.
US_TICKERS = {"^GSPC", "^IXIC", "^SOX", "^TNX"}
PRICE_SOURCE = {"naver": False, "corrections": [], "krxCloses": [], "krx": False}


def source_text() -> str:
    return "네이버 금융(KRX)·Yahoo Finance" if PRICE_SOURCE["naver"] else "Yahoo Finance"


def chart_footer() -> str:
    return f"자료: {source_text()} · 조정되지 않은 종가(배당락 반영 전 시장 체결가)"


def table_footer() -> str:
    return f"자료: {source_text()} · 등락은 직전 거래일 종가 대비 · 투자 권유 아님"


class NotTradingDay(RuntimeError):
    pass


def log(message: str) -> None:
    print(message, file=sys.stderr, flush=True)


def dround(value: float, digits: int) -> float:
    quant = Decimal("1").scaleb(-digits)
    rounded = Decimal(str(float(value))).quantize(quant, rounding=ROUND_HALF_UP)
    return float(rounded)


def fmt_num(value: float, digits: int) -> str:
    rounded = dround(value, digits)
    if digits <= 0:
        return f"{rounded:,.0f}"
    return f"{rounded:,.{digits}f}"


def fmt_signed(value: float, digits: int, suffix: str = "") -> str:
    rounded = dround(value, digits)
    if rounded > 0:
        body = fmt_num(rounded, digits)
        return f"+{body}{suffix}"
    if rounded < 0:
        return f"{fmt_num(rounded, digits)}{suffix}"
    return f"{fmt_num(0, digits)}{suffix}"


def kor_date(value: date) -> str:
    return f"{value.year}년 {value.month}월 {value.day}일"


def dot_date(value: date) -> str:
    return f"{value.year}.{value.month:02d}.{value.day:02d}"


def seoul_today() -> date:
    return datetime.now(KST).date()


def direction_word(pct: float) -> str:
    rounded = dround(pct, 2)
    if rounded > 0:
        return "올랐습니다"
    if rounded < 0:
        return "내렸습니다"
    return "보합이었습니다"


def magnitude(pct: float) -> str:
    size = abs(dround(pct, 2))
    if size >= 3:
        return "큰 폭으로 "
    if size >= 1:
        return "뚜렷이 "
    if size >= 0.3:
        return "소폭 "
    if size > 0:
        return "아주 소폭 "
    return ""


@contextmanager
def file_lock(path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    handle = path.open("a+")
    try:
        fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
        yield
    finally:
        fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
        handle.close()


def ensure_face(ttc_path: Path, index: int, cache_name: str) -> Path:
    FONT_CACHE.mkdir(parents=True, exist_ok=True)
    cached = FONT_CACHE / cache_name
    if cached.exists() and cached.stat().st_size > 1000:
        return cached
    from fontTools.ttLib import TTCollection

    collection = TTCollection(str(ttc_path))
    face = collection.fonts[index]
    face.save(str(cached))
    return cached


def load_fonts() -> tuple[Path, Path]:
    regular_ttc = Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc")
    bold_ttc = Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc")
    fallback = Path("/usr/share/fonts/truetype/wqy/wqy-microhei.ttc")
    try:
        regular = ensure_face(regular_ttc, 1, "NotoSansCJKkr-Regular.otf")
        bold = ensure_face(bold_ttc, 1, "NotoSansCJKkr-Bold.otf")
        return regular, bold
    except Exception as exc:  # pragma: no cover - environment fallback
        log(f"Noto Sans CJK KR 추출 실패, 대체 폰트를 씁니다: {exc}")
        if not fallback.exists():
            raise
        return fallback, fallback


def fetch_prices(start: date, end_exclusive: date) -> pd.DataFrame:
    import yfinance as yf

    tickers = [item["ticker"] for item in ASSETS]
    frame = yf.download(
        tickers,
        start=start.isoformat(),
        end=end_exclusive.isoformat(),
        auto_adjust=False,
        progress=False,
        threads=False,
        group_by="ticker",
    )
    if frame is None or frame.empty:
        raise RuntimeError("Yahoo Finance에서 시세를 받지 못했습니다.")
    return frame


def extract_bars(frame: pd.DataFrame, ticker: str) -> list[tuple[date, float]]:
    try:
        series = frame[ticker]["Close"]
    except Exception as exc:
        raise RuntimeError(f"{ticker} 종가 열이 없습니다.") from exc
    bars: list[tuple[date, float]] = []
    for idx, val in series.items():
        if pd.isna(val):
            continue
        stamp = pd.Timestamp(idx)
        bars.append((stamp.date(), float(val)))
    bars.sort(key=lambda item: item[0])
    if not bars:
        raise RuntimeError(f"{ticker} 종가가 비어 있습니다.")
    return bars


def bars_asof(bars: list[tuple[date, float]], target: date) -> tuple[tuple[date, float], tuple[date, float], list[tuple[date, float]]]:
    eligible = [bar for bar in bars if bar[0] <= target]
    if len(eligible) < 2:
        raise RuntimeError("직전 거래일과 비교할 종가가 부족합니다.")
    return eligible[-1], eligible[-2], eligible


def window_bars(bars: list[tuple[date, float]], asof: date, days: int = 31) -> list[tuple[date, float]]:
    start = asof - timedelta(days=days)
    window = [bar for bar in bars if start <= bar[0] <= asof]
    if len(window) >= 2:
        return window
    return bars[-22:]


def us_bars_for_brief(bars: list[tuple[date, float]], target: date) -> list[tuple[date, float]]:
    """브리핑 날짜 target 에 넣는 미국 일봉: D 16:30 KST 에 끝나 있는 세션(D 의 전날까지)만. 규칙은 insights.us_session_limit 참고."""
    limit = insights.us_session_limit(target)
    return [bar for bar in bars if bar[0] <= limit]


def present_quote(spec: dict, current: tuple[date, float], previous: tuple[date, float], history: list[tuple[date, float]]) -> dict:
    raw_close, raw_prev = current[1], previous[1]
    change = raw_close - raw_prev
    pct = change / raw_prev * 100 if raw_prev else 0.0
    kind = spec["kind"]
    close_digits = spec["decimals"]
    change_digits = spec["change_decimals"]
    if kind == "yield":
        close_text = f"{fmt_num(raw_close, close_digits)}%"
        change_text = fmt_signed(change * 100, 1, "bp")
        pct_text = change_text
    elif kind in {"krw", "fx"}:
        close_text = f"{fmt_num(raw_close, close_digits)}원"
        change_text = f"{fmt_signed(change, change_digits)}원"
        pct_text = fmt_signed(pct, 2, "%")
    else:
        close_text = fmt_num(raw_close, close_digits)
        change_text = fmt_signed(change, change_digits)
        pct_text = fmt_signed(pct, 2, "%")
    shown = window_bars(history, current[0])
    return {
        "id": spec["id"],
        "ticker": spec["ticker"],
        "name": spec["name"],
        "kind": kind,
        "color": spec["color"],
        "ylabel": spec["ylabel"],
        "decimals": close_digits,
        "close": dround(raw_close, close_digits if kind != "yield" else 3),
        "prevClose": dround(raw_prev, close_digits if kind != "yield" else 3),
        "change": dround(change * 100, 1) if kind == "yield" else dround(change, change_digits),
        "changePct": dround(pct, 2),
        "date": current[0].isoformat(),
        "prevDate": previous[0].isoformat(),
        "closeText": close_text,
        "prevCloseText": (
            f"{fmt_num(raw_prev, close_digits)}%"
            if kind == "yield"
            else f"{fmt_num(raw_prev, close_digits)}원"
            if kind in {"krw", "fx"}
            else fmt_num(raw_prev, close_digits)
        ),
        "changeText": change_text,
        "changePctText": pct_text,
        "dateText": dot_date(current[0]),
        "prevDateText": dot_date(previous[0]),
        "dateKorean": kor_date(current[0]),
        "prevDateKorean": kor_date(previous[0]),
        "series": [
            {"date": bar[0].isoformat(), "close": dround(bar[1], 4 if kind == "yield" else 2)}
            for bar in shown
        ],
    }


def fred_series(series_id: str) -> pd.DataFrame:
    url = f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={series_id}"
    response = requests.get(url, timeout=40, headers={"User-Agent": "mak-brief/1.0"})
    response.raise_for_status()
    frame = pd.read_csv(io.StringIO(response.text))
    value_col = series_id
    frame[value_col] = pd.to_numeric(frame[value_col], errors="coerce")
    frame["observation_date"] = pd.to_datetime(frame["observation_date"])
    frame = frame.dropna(subset=[value_col]).sort_values("observation_date")
    if frame.empty:
        raise RuntimeError(f"FRED 계열 {series_id}가 비어 있습니다.")
    return frame


def latest_on_or_before(frame: pd.DataFrame, series_id: str, target: date) -> tuple[date, float] | None:
    stamp = pd.Timestamp(target)
    eligible = frame[frame["observation_date"] <= stamp]
    if eligible.empty:
        return None
    row = eligible.iloc[-1]
    return row["observation_date"].date(), float(row[series_id])


def yoy_on(frame: pd.DataFrame, series_id: str, target: date) -> dict | None:
    latest = latest_on_or_before(frame, series_id, target)
    if latest is None:
        return None
    latest_date, latest_value = latest
    previous_stamp = pd.Timestamp(latest_date) - pd.DateOffset(years=1)
    earlier = frame[frame["observation_date"] <= previous_stamp]
    payload = {
        "date": latest_date.isoformat(),
        "value": dround(latest_value, 3),
        "yoy": None,
    }
    if earlier.empty:
        return payload
    base = float(earlier.iloc[-1][series_id])
    if base:
        payload["yoy"] = dround((latest_value / base - 1) * 100, 2)
    return payload


def fetch_macro(target: date) -> dict:
    macro: dict = {"ok": False, "error": None}
    try:
        upper = fred_series("DFEDTARU")
        lower = fred_series("DFEDTARL")
        funds = fred_series("DFF")
        cpi = fred_series("CPIAUCSL")
        ppi = fred_series("PPIFIS")
        upper_point = latest_on_or_before(upper, "DFEDTARU", target)
        lower_point = latest_on_or_before(lower, "DFEDTARL", target)
        funds_point = latest_on_or_before(funds, "DFF", target)
        macro.update(
            {
                "ok": True,
                "fedTargetHigh": None if upper_point is None else dround(upper_point[1], 2),
                "fedTargetHighDate": None if upper_point is None else upper_point[0].isoformat(),
                "fedTargetLow": None if lower_point is None else dround(lower_point[1], 2),
                "fedTargetLowDate": None if lower_point is None else lower_point[0].isoformat(),
                "effectiveFunds": None if funds_point is None else dround(funds_point[1], 2),
                "effectiveFundsDate": None if funds_point is None else funds_point[0].isoformat(),
                "cpi": yoy_on(cpi, "CPIAUCSL", target),
                "ppi": yoy_on(ppi, "PPIFIS", target),
            }
        )
    except Exception as exc:
        macro["error"] = str(exc)
        log(f"FRED 조회 실패: {exc}")
    return macro


def unfold_ics(text: str) -> list[str]:
    lines: list[str] = []
    for raw in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if raw.startswith((" ", "\t")) and lines:
            lines[-1] += raw[1:]
        else:
            lines.append(raw)
    return lines


def parse_ics_events(text: str) -> list[dict]:
    events: list[dict] = []
    current: dict | None = None
    for line in unfold_ics(text):
        if line == "BEGIN:VEVENT":
            current = {}
            continue
        if line == "END:VEVENT":
            if current:
                events.append(current)
            current = None
            continue
        if current is None or ":" not in line:
            continue
        key, value = line.split(":", 1)
        current[key] = value.replace("\\,", ",").replace("\\n", " ")
    return events


def parse_ics_start(props: dict) -> datetime | None:
    for key, value in props.items():
        if key.startswith("DTSTART") and "T" in value:
            try:
                return datetime.strptime(value[:15], "%Y%m%dT%H%M%S")
            except ValueError:
                return None
    return None


def fetch_releases(on_or_after: date) -> dict:
    payload: dict = {"ok": False, "error": None, "items": []}
    try:
        response = cffi_requests.get(BLS_ICS, impersonate="chrome", timeout=40)
        response.raise_for_status()
        chosen: dict[str, datetime] = {}
        for event in parse_ics_events(response.text):
            summary = event.get("SUMMARY", "")
            if summary not in RELEASE_LABELS:
                continue
            start = parse_ics_start(event)
            if start is None or start.date() < on_or_after:
                continue
            current = chosen.get(summary)
            if current is None or start < current:
                chosen[summary] = start
        items = []
        for summary, start in chosen.items():
            items.append(
                {
                    "name": RELEASE_LABELS[summary],
                    "nameEn": summary,
                    "date": start.date().isoformat(),
                    "time": start.strftime("%H:%M"),
                    "timezone": "US-Eastern",
                }
            )
        items.sort(key=lambda item: (item["date"], item["time"], item["name"]))
        payload["ok"] = True
        payload["items"] = items
    except Exception as exc:
        payload["error"] = str(exc)
        log(f"BLS 일정 조회 실패: {exc}")
    return payload


def end_label(quote: dict) -> str:
    if quote["kind"] == "yield":
        return f"{quote['closeText']} {quote['changeText']}"
    return f"{quote['closeText']} {quote['changePctText']}"


def end_color(quote: dict) -> str:
    if quote["kind"] == "yield":
        probe = quote["change"]
    else:
        probe = quote["changePct"]
    if probe > 0:
        return UP
    if probe < 0:
        return DOWN
    return FLAT


# ---------------------------------------------------------------------------
# 차트 그림 (휴대폰 폭 412px에 줄여 봐도 읽히도록 1080px 폭, 큰 글자)
# 색: 한국식 — 빨강=상승, 파랑=하락. 선은 방향색이 아니라 중립색으로 그린다.
# ---------------------------------------------------------------------------
CHART_W_IN = 7.2
CHART_DPI = 150
LINE_INK = "#2F3742"
SIGN_UP = "▲"
SIGN_DOWN = "▼"
SIGN_FLAT = "―"


def sign_of(value: float, digits: int = 2) -> int:
    rounded = dround(value, digits)
    return 1 if rounded > 0 else -1 if rounded < 0 else 0


def arrow(value: float, digits: int = 2) -> str:
    sign = sign_of(value, digits)
    return SIGN_UP if sign > 0 else SIGN_DOWN if sign < 0 else SIGN_FLAT


def quote_sign(quote: dict) -> int:
    return sign_of(quote["change"] if quote["kind"] == "yield" else quote["changePct"])


def quote_color(quote: dict) -> str:
    sign = quote_sign(quote)
    return UP if sign > 0 else DOWN if sign < 0 else FLAT


def abs_pct_text(quote: dict) -> str:
    """등락 폭을 부호 없이 화살표와 함께: ▲4.34% / ▼1.20% / ▲8.8bp."""
    mark = SIGN_UP if quote_sign(quote) > 0 else SIGN_DOWN if quote_sign(quote) < 0 else SIGN_FLAT
    text = quote["changePctText"].lstrip("+-")
    return f"{mark}{text}"


def abs_change_text(quote: dict) -> str:
    return quote["changeText"].lstrip("+-")


def month_stats(quote: dict) -> dict | None:
    series = quote["series"]
    if len(series) < 2:
        return None
    first, last = series[0], series[-1]
    high = max(series, key=lambda point: point["close"])
    low = min(series, key=lambda point: point["close"])
    pct = (last["close"] - first["close"]) / first["close"] * 100 if first["close"] else 0.0
    return {"first": first, "last": last, "high": high, "low": low, "pct": dround(pct, 2)}


def level_text(quote: dict, value: float) -> str:
    """시계열 값(고점·저점 등)을 자산 종류에 맞는 글자로."""
    kind = quote["kind"]
    if kind == "yield":
        return f"{fmt_num(value, 3)}%"
    if kind == "krw":
        return f"{fmt_num(value, 0)}원"
    if kind == "fx":
        return f"{fmt_num(value, 2)}원"
    return fmt_num(value, 2)


def short_date(iso: str) -> str:
    d = date.fromisoformat(iso)
    return f"{d.month}/{d.day}"


def month_pct_text(pct: float, kind: str) -> str:
    if kind == "yield":
        return ""
    mark = arrow(pct)
    return f"{mark}{abs(pct):.2f}%"


def pct_color(pct: float) -> str:
    sign = sign_of(pct)
    return UP if sign > 0 else DOWN if sign < 0 else FLAT


def _font_props(fonts: tuple[Path, Path]):
    regular, bold = fonts
    font_manager.fontManager.addfont(str(regular))
    font_manager.fontManager.addfont(str(bold))
    plt.rcParams["font.family"] = font_manager.FontProperties(fname=str(regular)).get_name()
    plt.rcParams["axes.unicode_minus"] = False
    return regular, bold


def render_line_chart(path: Path, title: str, subtitle: str, quotes: list[dict], fonts: tuple[Path, Path]) -> None:
    regular, bold = _font_props(fonts)

    def fp(face: Path, size: float) -> font_manager.FontProperties:
        return font_manager.FontProperties(fname=str(face), size=size)

    n = len(quotes)
    head_in, foot_in, panel_in, gap_in = 1.95, 1.3, 3.8, 1.3
    axis_in = panel_in - gap_in
    fig_h = head_in + foot_in + n * panel_in - gap_in + 0.0
    fig = plt.figure(figsize=(CHART_W_IN, fig_h), dpi=CHART_DPI, facecolor="white")
    top = 1 - (head_in / fig_h)
    bottom = foot_in / fig_h
    grid = fig.add_gridspec(n, 1, left=0.165, right=0.955, top=top, bottom=bottom, hspace=gap_in / axis_in)
    fig.text(0.05, 1 - 0.20 / fig_h, title, fontproperties=fp(bold, 22), color=INK, ha="left", va="top")
    fig.text(0.05, 1 - 0.66 / fig_h, subtitle, fontproperties=fp(regular, 14.5), color="#5B636C", ha="left", va="top")
    for index, quote in enumerate(quotes):
        axis = fig.add_subplot(grid[index, 0])
        axis.set_facecolor("white")
        series = quote["series"]
        xs = [datetime.fromisoformat(point["date"]) for point in series]
        ys = [point["close"] for point in series]
        stats = month_stats(quote)
        ymin, ymax = min(ys), max(ys)
        span = (ymax - ymin) or max(abs(ymax) * 0.02, 1)
        axis.set_ylim(ymin - span * 0.30, ymax + span * 0.30)
        lower = axis.get_ylim()[0]
        axis.fill_between(xs, ys, lower, color=LINE_INK, alpha=0.07, linewidth=0, zorder=2)
        axis.plot(xs, ys, color=LINE_INK, linewidth=2.8, solid_capstyle="round", solid_joinstyle="round", zorder=3)
        color = quote_color(quote)
        axis.scatter([xs[-1]], [ys[-1]], s=120, color=color, edgecolor="white", linewidth=2, zorder=5)
        if stats:
            for key, dy, va in (("high", 9, "bottom"), ("low", -9, "top")):
                point = stats[key]
                if point["date"] == series[-1]["date"]:
                    continue
                px_x = datetime.fromisoformat(point["date"])
                axis.scatter([px_x], [point["close"]], s=44, color="white", edgecolor="#6B737C", linewidth=1.8, zorder=4)
                ratio = (px_x - xs[0]) / (xs[-1] - xs[0]) if xs[-1] != xs[0] else 0.5
                ha = "left" if ratio < 0.18 else "right" if ratio > 0.82 else "center"
                axis.annotate(
                    f"{'고' if key == 'high' else '저'} {level_text(quote, point['close']).replace('원', '')}",
                    xy=(px_x, point["close"]),
                    xytext=(0, dy),
                    textcoords="offset points",
                    ha=ha,
                    va=va,
                    fontproperties=fp(regular, 13.5),
                    color="#4D555E",
                    annotation_clip=False,
                )
        # 머리글: 첫 줄 이름 / 종가, 둘째 줄 한 달 / 전일 대비
        axis.annotate(quote["name"], xy=(0, 1), xycoords="axes fraction", xytext=(-59, 46), textcoords="offset points",
                      ha="left", va="bottom", fontproperties=fp(bold, 19), color=INK, annotation_clip=False)
        axis.annotate(quote["closeText"], xy=(1, 1), xycoords="axes fraction", xytext=(0, 46), textcoords="offset points",
                      ha="right", va="bottom", fontproperties=fp(bold, 19), color=INK, annotation_clip=False)
        if stats and quote["kind"] != "yield":
            month_label = f"한 달 {month_pct_text(stats['pct'], quote['kind'])}"
            month_color = pct_color(stats["pct"])
        elif stats:
            delta_bp = dround((stats["last"]["close"] - stats["first"]["close"]) * 100, 1)
            month_label = f"한 달 {arrow(delta_bp, 1)}{abs(delta_bp):.1f}bp"
            month_color = pct_color(delta_bp)
        else:
            month_label, month_color = "", MUTED
        axis.annotate(month_label, xy=(0, 1), xycoords="axes fraction", xytext=(-59, 20), textcoords="offset points",
                      ha="left", va="bottom", fontproperties=fp(bold, 15), color=month_color, annotation_clip=False)
        day_label = f"전일 {abs_pct_text(quote)}"
        if quote["kind"] != "yield":
            day_label += f" ({quote['changeText']})"
        axis.annotate(day_label, xy=(1, 1), xycoords="axes fraction", xytext=(0, 20), textcoords="offset points",
                      ha="right", va="bottom", fontproperties=fp(bold, 15), color=color, annotation_clip=False)
        axis.yaxis.grid(True, color=GRID, linewidth=1.0)
        axis.xaxis.grid(False)
        axis.set_axisbelow(True)
        for spine in axis.spines.values():
            spine.set_visible(False)
        axis.tick_params(axis="y", colors="#5B636C", length=0, labelsize=14)
        axis.tick_params(axis="x", colors="#3F474F", length=0, labelsize=14, pad=6)
        axis.yaxis.set_major_locator(plt.MaxNLocator(3, prune=None))
        digits = 3 if quote["kind"] == "yield" else 2 if quote["kind"] == "fx" and ymax < 100 else 0
        big_krw = quote["kind"] == "krw" and ymax >= 1_000_000

        def y_fmt(value, _pos, digits=digits, big_krw=big_krw):
            if big_krw:
                return f"{value / 10_000:,.0f}만"
            return f"{value:,.{digits}f}"

        axis.yaxis.set_major_formatter(plt.FuncFormatter(y_fmt))
        axis.xaxis.set_major_locator(mdates.DayLocator(bymonthday=[1, 15]))
        axis.xaxis.set_major_formatter(mdates.DateFormatter("%m/%d"))
        axis.set_xlim(xs[0] - timedelta(days=0.8), xs[-1] + timedelta(days=0.8))
    fig.text(0.05, 0.66 / fig_h, "동그라미(○)는 한 달 중 고점·저점입니다.", fontproperties=fp(regular, 12.5), color="#6B737C", ha="left", va="bottom")
    fig.text(0.05, 0.18 / fig_h, chart_footer(), fontproperties=fp(regular, 12), color="#6B737C", ha="left", va="bottom")
    fig.savefig(path, facecolor="white")
    plt.close(fig)


def render_table(path: Path, title: str, subtitle: str, quotes: list[dict], fonts: tuple[Path, Path]) -> None:
    """한눈에 보는 마감 성적: 휴대폰에서 읽히는 행 카드. 이름 / 종가 / 등락(▲▼)."""
    regular, bold = fonts
    f_title = ImageFont.truetype(str(bold), 46)
    f_sub = ImageFont.truetype(str(regular), 28)
    f_name = ImageFont.truetype(str(bold), 38)
    f_note = ImageFont.truetype(str(regular), 25)
    f_close = ImageFont.truetype(str(bold), 42)
    f_move = ImageFont.truetype(str(bold), 32)
    f_foot = ImageFont.truetype(str(regular), 23)
    width, margin = 1080, 44
    top_h, row_h, foot_h = 168, 126, 86
    height = top_h + row_h * len(quotes) + foot_h
    image = Image.new("RGB", (width, height), "white")
    draw = ImageDraw.Draw(image)
    draw.text((margin, 34), title, font=f_title, fill=INK)
    draw.text((margin, 98), subtitle, font=f_sub, fill="#5B636C")
    for i, quote in enumerate(quotes):
        y0 = top_h + i * row_h
        color = quote_color(quote)
        if i % 2 == 1:
            draw.rectangle((margin - 12, y0, width - margin + 12, y0 + row_h), fill=ROW_ALT)
        draw.rectangle((margin - 12, y0 + 14, margin - 5, y0 + row_h - 14), fill=color)
        draw.text((margin + 14, y0 + 20), quote["name"], font=f_name, fill=INK)
        prev = short_date(quote["prevDate"])
        draw.text((margin + 14, y0 + 74), f"{prev} 종가 대비", font=f_note, fill="#5B636C")
        right = width - margin
        close = quote["closeText"]
        draw.text((right - draw.textlength(close, font=f_close), y0 + 16), close, font=f_close, fill=INK)
        move = abs_pct_text(quote)
        if quote["kind"] != "yield":
            move += f"  ({quote['changeText']})"
        draw.text((right - draw.textlength(move, font=f_move), y0 + 74), move, font=f_move, fill=color)
        draw.line((margin - 12, y0 + row_h, width - margin + 12, y0 + row_h), fill=LINE, width=1)
    draw.text((margin, height - foot_h + 22), table_footer(), font=f_foot, fill="#6B737C")
    image.save(path, format="PNG", optimize=True)


def build_title(target: date, kospi: dict, samsung: dict) -> str:
    head = f"{target.month}월 {target.day}일 마감"
    pct = dround(kospi["changePct"], 2)
    if pct > 0.05:
        move = f"코스피 {abs(pct):.2f}% 상승"
    elif pct < -0.05:
        move = f"코스피 {abs(pct):.2f}% 하락"
    else:
        move = f"코스피 {kospi['closeText']}"
    return f"{head} — {move}, 삼성전자 {samsung['closeText']}"



# ---------------------------------------------------------------------------
# 글: 짧은 문장, 글머리표, 굵은 숫자. 파이프라인이 만든 숫자만 다시 배치한다.
# ---------------------------------------------------------------------------
def both_word(a: dict, b: dict, up: str = "올랐습니다", down: str = "내렸습니다") -> str:
    sa, sb = quote_sign(a), quote_sign(b)
    if sa > 0 and sb > 0:
        return f"둘 다 {up}"
    if sa < 0 and sb < 0:
        return f"둘 다 {down}"
    if sa == 0 and sb == 0:
        return "둘 다 보합입니다"
    return "방향이 엇갈렸습니다"


def bold_close(quote: dict, label: str | None = None) -> str:
    return f"**{label or quote['name']} {quote['closeText']}** {abs_pct_text(quote)}"


def change_phrase(quote: dict) -> str:
    """전일 대비 변화를 한 줄로: ▲204.47포인트 (+4.34%)."""
    mark = SIGN_UP if quote_sign(quote) > 0 else SIGN_DOWN if quote_sign(quote) < 0 else SIGN_FLAT
    if quote["kind"] == "yield":
        return f"{mark}{abs_change_text(quote)}"
    unit = "포인트" if quote["kind"] == "index" else ""
    return f"{mark}{abs_change_text(quote)}{unit} ({quote['changePctText']})"


def day_bullet(quote: dict) -> str:
    prev = short_date(quote["prevDate"])
    return f"종가 **{quote['closeText']}** · {prev} 대비 {change_phrase(quote)}"


def month_bullets(quote: dict) -> list[str]:
    stats = month_stats(quote)
    if not stats:
        return [f"한 달 구간을 그리기에는 거래일이 부족합니다."]
    first, high, low = stats["first"], stats["high"], stats["low"]
    if quote["kind"] == "yield":
        delta = dround((stats["last"]["close"] - first["close"]) * 100, 1)
        change = f"{arrow(delta, 1)}{abs(delta):.1f}bp"
    else:
        change = month_pct_text(stats["pct"], quote["kind"])
    return [
        f"한 달 전({short_date(first['date'])}) {level_text(quote, first['close'])} 대비 **{change}**",
        f"한 달 고점 {level_text(quote, high['close'])} ({short_date(high['date'])})",
        f"한 달 저점 {level_text(quote, low['close'])} ({short_date(low['date'])})",
    ]


def asset_block(quote: dict, label: str | None = None, with_month: bool = True) -> list[str]:
    lines = [f"### {label or quote['name']}", "", f"- {day_bullet(quote)}"]
    if with_month:
        lines += [f"- {text}" for text in month_bullets(quote)]
    lines.append("")
    return lines


def fx_side(fx: dict) -> str:
    if fx["change"] > 0:
        return "원화\u00a0약세"
    if fx["change"] < 0:
        return "원화\u00a0강세"
    return "환율 보합"


def fx_pending() -> bool:
    """원/달러가 다음 영업일 행이 생기기 전 잠정 고시인가. PRICE_SOURCE['fx'].final 을 본다."""
    info = PRICE_SOURCE.get("fx") or {}
    return bool(PRICE_SOURCE.get("fxNaver")) and not info.get("final", True)


def tag_insight_fx(lines: list[str]) -> list[str]:
    """인사이트 근거·본문에 원/달러가 있으면 '잠정'을 붙인다(고시가 아직 확정되지 않은 브리프)."""
    if not fx_pending():
        return lines
    out: list[str] = []
    for line in lines:
        if "원/달러" in line and "잠정" not in line:
            out.append(line.rstrip() + " · 잠정")
        else:
            out.append(line)
    return out


def build_summary(target: date, quotes: dict[str, dict]) -> list[str]:
    kospi, kosdaq = quotes["KS11"], quotes["KQ11"]
    samsung, hynix = quotes["005930"], quotes["000660"]
    fx, spx, nasdaq, sox, bond = quotes["KRW"], quotes["GSPC"], quotes["IXIC"], quotes["SOX"], quotes["TNX"]
    line1 = f"{bold_close(kospi)}, {bold_close(kosdaq)} — {both_word(kospi, kosdaq)}."
    line2 = f"{bold_close(samsung)}, {bold_close(hynix)} — {both_word(samsung, hynix)}."
    if abs(hynix["changePct"]) > abs(samsung["changePct"]):
        line2 += " 등락 폭은 SK하이닉스가 더 컸습니다."
    elif abs(samsung["changePct"]) > abs(hynix["changePct"]):
        line2 += " 등락 폭은 삼성전자가 더 컸습니다."
    us_prefix = "미국 " if spx["date"] == target.isoformat() else f"미국({short_date(spx['date'])} 종가) "
    line3 = (
        f"{us_prefix}**S&P 500** {abs_pct_text(spx)}, **나스닥** {abs_pct_text(nasdaq)}, **SOX** {abs_pct_text(sox)} · "
        f"**원/달러 {fx['closeText']}{' · 잠정' if fx_pending() else ''}** ({fx_side(fx)}) · **미 10년물 {bond['closeText']}** {abs_pct_text(bond)}"
    )
    return [line1, line2, line3]


def plain_inline(text: str) -> str:
    return text.replace("**", "")


def macro_bullets(macro: dict) -> list[str]:
    if not macro.get("ok"):
        return ["이번 생성에서는 FRED에서 기준금리와 물가 수치를 확인하지 못했습니다. 확인되지 않은 숫자는 적지 않습니다."]
    bullets: list[str] = []
    low, high = macro.get("fedTargetLow"), macro.get("fedTargetHigh")
    if low is not None and high is not None:
        bullets.append(f"연준 목표금리 **{low:.2f}~{high:.2f}%** (FRED DFEDTARL·DFEDTARU, {macro.get('fedTargetLowDate')} 기준)")
    funds = macro.get("effectiveFunds")
    if funds is not None:
        bullets.append(f"실효 연방기금금리(DFF) **{funds:.2f}%** ({macro.get('effectiveFundsDate')} 기준)")
    for key, label in (("cpi", "소비자물가(CPI, 계절조정)"), ("ppi", "생산자물가(PPI 최종수요)")):
        point = macro.get(key) or {}
        if not point:
            continue
        observed = date.fromisoformat(point["date"])
        if point.get("yoy") is None:
            bullets.append(f"{label} {observed.year}년 {observed.month}월 지수 {fmt_num(point['value'], 3)} (1년 전 같은 달 수치가 없어 전년 대비는 적지 않습니다)")
        else:
            bullets.append(
                f"{label} {observed.year}년 {observed.month}월, 전년 동월 대비 **{point['yoy']:.2f}%** (지수 {fmt_num(point['value'], 3)})"
            )
    return bullets


ET = ZoneInfo("America/New_York")


def release_when(item: dict) -> tuple[str, str]:
    """발표 일시를 한국시간 기준 '12/4(금) 22:30'과 '미국 08:30 ET'로."""
    when = date.fromisoformat(item["date"])
    hour, minute = (int(part) for part in item["time"].split(":"))
    et = datetime(when.year, when.month, when.day, hour, minute, tzinfo=ET)
    kst = et.astimezone(KST)
    day = f"{kst.month}/{kst.day}({WEEKDAYS[kst.weekday()][0]}) {kst.strftime('%H:%M')}"
    return day, f"미국 {item['time']} ET"


def checkpoint_lines(releases: dict) -> list[str]:
    if releases.get("ok") and releases.get("items"):
        lines = ["미국 노동통계국(BLS)이 공개한 일정입니다. 맨 앞 시각은 한국시간입니다.", ""]
        for item in releases["items"]:
            day, hours = release_when(item)
            lines.append(f"- **{day}** {item['name']} ({hours})")
        lines += ["", "일정은 바뀔 수 있으니 발표 당일에는 BLS 캘린더를 다시 확인하세요."]
        return lines
    if not releases.get("ok"):
        return ["이번 생성에서는 BLS 발표 일정을 확인하지 못했습니다. 일자는 비워 둡니다."]
    return ["기준일 이후로 BLS 일정에 잡힌 주요 발표(고용·CPI·PPI)가 없습니다."]


def build_post(target: date, quotes: dict[str, dict], macro: dict, releases: dict, title: str, summary: list[str], insights_result: dict | None = None) -> str:
    kospi, kosdaq = quotes["KS11"], quotes["KQ11"]
    samsung, hynix = quotes["005930"], quotes["000660"]
    fx, spx, nasdaq, sox, bond = quotes["KRW"], quotes["GSPC"], quotes["IXIC"], quotes["SOX"], quotes["TNX"]
    parts: list[str] = [
        f"# {title}",
        "",
        "## 핵심 요약",
        "",
        *[f"- {line}" for line in summary],
        "",
        f"{kor_date(target)} {WEEKDAYS[target.weekday()]} 마감 기준입니다. ▲ 상승 · ▼ 하락, 등락은 직전 거래일 종가 대비입니다.",
        "",
        "[[IMAGE:04_daily_table.png]]",
        "",
        "## 코스피·코스닥",
        "",
        *asset_block(kospi),
        *asset_block(kosdaq),
        "[[IMAGE:01_kospi_kosdaq.png]]",
        "",
        "## 삼성전자·SK하이닉스",
        "",
        *asset_block(samsung),
        *asset_block(hynix),
        "[[IMAGE:02_samsung_skhynix.png]]",
        "",
        "## 미국 증시·환율·금리",
        "",
        *asset_block(spx, "S&P 500"),
        *asset_block(nasdaq, "나스닥", with_month=False),
        *asset_block(sox, "필라델피아 반도체지수(SOX)", with_month=False),
    ]
    if spx["date"] != target.isoformat():
        parts += [
            f"한국 기준일({short_date(target.isoformat())})과 미국 종가의 날짜가 다릅니다. 미국 지수는 {short_date(spx['date'])} 종가이고, 비교 대상은 {short_date(spx['prevDate'])} 종가입니다.",
            "",
        ]
    parts += [
        "### 원/달러 환율",
        "",
        f"- {'잠정' if fx_pending() else '종가'} **{fx['closeText']}** · {short_date(fx['prevDate'])} 대비 {change_phrase(fx)}{' · 다음 영업일 고시 행이 생기면 확정' if fx_pending() else ''}",
        f"- 이날은 **{fx_side(fx)}**입니다. 환율이 오르면 원화가 달러 대비 약하다는 뜻입니다.",
        "",
        "### 미국 10년물 금리",
        "",
        f"- 종가 **{bond['closeText']}** · {short_date(bond['prevDate'])} {bond['prevCloseText']}에서 {change_phrase(bond)}",
        "",
        "[[IMAGE:03_us_fx_yield.png]]",
        "",
        "## 금리·물가",
        "",
        *[f"- {line}" for line in macro_bullets(macro)],
        "",
        "## 다음 체크포인트",
        "",
        *checkpoint_lines(releases),
        "",
        *(tag_insight_fx(insights.insight_lines(insights_result)) if insights_result is not None else []),
        "---",
        "",
        DISCLAIMER,
        "",
        f"자료: {source_text()}, FRED, BLS. 주가는 조정되지 않은 종가이며, 배당락을 반영하기 전의 시장 체결가입니다.",
        "",
        " ".join(f"#{tag}" for tag in HASHTAGS),
        "",
    ]
    return "\n".join(parts).replace("\n\n\n", "\n\n")


def build_excerpt(summary: list[str]) -> str:
    text = " ".join(plain_inline(line) for line in summary[:2])
    return text[:180].rstrip()


def build_snapshot(target: date, quotes: list[dict], macro: dict, releases: dict, title: str) -> dict:
    by_id = {quote["id"]: quote for quote in quotes}
    images = [
        {"file": "04_daily_table.png", "caption": "한눈에 보는 마감 성적", "quoteIds": [item["id"] for item in ASSETS]},
        {"file": "01_kospi_kosdaq.png", "caption": "코스피·코스닥 한 달 추이", "quoteIds": ["KS11", "KQ11"]},
        {"file": "02_samsung_skhynix.png", "caption": "삼성전자·SK하이닉스 한 달 추이", "quoteIds": ["005930", "000660"]},
        {
            "file": "03_us_fx_yield.png",
            "caption": "미국 증시·환율·금리 한 달 추이",
            "quoteIds": ["GSPC", "IXIC", "SOX", "KRW", "TNX"],
        },
    ]
    public_quotes = []
    for quote in quotes:
        public = {key: value for key, value in quote.items() if key != "series"}
        public_quotes.append(public)
    return {
        "date": target.isoformat(),
        "weekday": WEEKDAYS[target.weekday()],
        "generatedAt": datetime.now(KST).isoformat(timespec="seconds"),
        "timezone": "Asia/Seoul",
        "title": title,
        "excerpt": "",
        "hashtags": HASHTAGS,
        "disclaimer": DISCLAIMER,
        "sources": (["네이버 금융(KRX)"] if PRICE_SOURCE["naver"] else []) + ["Yahoo Finance", "FRED", "BLS"],
        "priceBasis": (kr_price_basis_text() if PRICE_SOURCE["naver"] else "") + (("원/달러: 네이버 금융(하나은행 고시) 일별 종가. 그 외: " if (PRICE_SOURCE.get("fx") or {}).get("final", True) else "원/달러: 네이버 금융(하나은행 고시) — 고시회차가 이어지는 중이라 다음 영업일 시작 뒤 확정되는 잠정값. 그 외: ") if PRICE_SOURCE.get("fxNaver") else "그 외: " if PRICE_SOURCE["naver"] else "") + "Yahoo Finance unadjusted Close. 배당락 반영 전 시장 체결가.",
        "priceCorrections": PRICE_SOURCE["corrections"],
        "krxCloses": PRICE_SOURCE["krxCloses"],
        "krxApplied": dict(PRICE_SOURCE["krxApplied"]),
        "fx": PRICE_SOURCE.get("fx"),
        "images": images,
        "quotes": public_quotes,
        "series": {quote["id"]: quote["series"] for quote in quotes},
        "macro": macro,
        "releases": releases,
        "quoteOrder": [item["id"] for item in ASSETS],
        "_by_id": by_id,
    }


KRX_BASIS_ALL = "한국 종목: KRX 정규장 종가(15:30 마감 체결가, 시간외·대체거래소 제외). 코스피·코스닥: 네이버 금융(KRX). "
KRX_BASIS_NONE = "한국 종목: 네이버 금융(KRX 체결 종가). "


def _topic(word: str) -> str:
    """은/는."""
    last = word[-1] if word else ""
    code = ord(last)
    return "은" if 0xAC00 <= code <= 0xD7A3 and (code - 0xAC00) % 28 else "는"


def kr_price_basis_text() -> str:
    """한국 종목 종가 기준 문구. 모든 종목이 KRX 정규장 종가면 전체 문구, 일부만이면 종목 이름을 적은 부분 문구, 하나도 아니면 예전 문구."""
    if PRICE_SOURCE.get("krx"):
        return KRX_BASIS_ALL
    applied = PRICE_SOURCE.get("krxApplied") or {}
    if PRICE_SOURCE.get("krxPartial") and any(applied.values()):
        names = {spec["id"]: spec["name"] for spec in ASSETS}
        yes = "·".join(names.get(key, key) for key, ok in applied.items() if ok)
        no = "·".join(names.get(key, key) for key, ok in applied.items() if not ok)
        return (
            f"한국 종목: {yes}{_topic(yes)} KRX 정규장 종가(15:30 마감 체결가, 시간외·대체거래소 제외), "
            f"{no}는 네이버 금융 일봉 종가(시간외·대체거래소 체결 포함 가능). 코스피·코스닥: 네이버 금융(KRX). "
        )
    return KRX_BASIS_NONE


def use_krx_close(spec: dict, code: str, bars: list[tuple[date, float]], anchor: date, target: date) -> tuple[list[tuple[date, float]], bool]:
    """한국 종목 일봉(통합 시세) 종가는 15:30 이후 시간외·NXT 체결이 섞여 시각마다 바뀐다(v18 라이브 QA: 같은 날 172,900/172,800/172,700).
    그래서 종목은 KRX 정규장 종가(15:30 분봉)로 바꾼다. 기술적 분석 카드도 같은 값을 쓴다(technical.apply_krx_closes).
    기준일과 직전 봉이 모두 분봉 보관 범위(최근 약 7영업일)에 있을 때만 바꾼다. 못 받으면 일봉 값 그대로이고 False 를 돌려준다."""
    try:
        krx_closes = naver_prices.fetch_krx_closes(code, anchor)
        applicable = naver_prices.krx_applicable(bars, krx_closes, target)
        bars, diffs = naver_prices.apply_krx_closes(bars, krx_closes, target)
    except Exception as exc:  # noqa: BLE001 - 분봉을 못 받으면 일봉 종가를 그대로 쓴다
        log(f"{spec['name']} KRX 정규장 종가(분봉)를 받지 못해 일봉 종가를 씁니다: {exc}")
        return bars, False
    for diff in diffs:
        log(f"{spec['name']} {diff['date']} 종가: 네이버 일봉 {diff['daily']:,.0f} → KRX 정규장 {diff['krx']:,.0f} 채택")
        PRICE_SOURCE["krxCloses"].append({"id": spec["id"], **diff})
    if not applicable:
        log(f"{spec['name']} 기준일·직전 봉의 KRX 정규장 종가가 분봉 범위에 없어 일봉 종가를 씁니다.")
    return bars, applicable


def generate(date_str: str | None, out_root: Path) -> dict:
    today = seoul_today()
    if date_str:
        try:
            requested = date.fromisoformat(date_str)
        except ValueError as exc:
            raise RuntimeError("날짜는 YYYY-MM-DD 형식이어야 합니다.") from exc
        anchor = requested
    else:
        requested = None
        anchor = today
    start = anchor - timedelta(days=80)
    frame = fetch_prices(start, anchor + timedelta(days=1))
    kospi_bars = extract_bars(frame, "^KS11")
    if requested is None:
        eligible = [bar[0] for bar in kospi_bars if bar[0] <= today]
        if not eligible:
            raise NotTradingDay("최근 코스피 종가를 찾지 못했습니다.")
        target = eligible[-1]
    else:
        if requested not in {bar[0] for bar in kospi_bars}:
            # 야후가 그 날 코스피 봉의 종가를 비워 둘 때가 있다(2026-12-03 00:30 KST, 12/2 봉 close=None). 네이버(KRX) 일봉으로 확인한다.
            try:
                kospi_bars, _ = naver_prices.prefer_naver(kospi_bars, naver_prices.fetch_naver_bars("KOSPI", start, anchor, index=True))
            except Exception as exc:  # noqa: BLE001
                log(f"코스피 일봉을 네이버에서도 받지 못했습니다: {exc}")
        if requested not in {bar[0] for bar in kospi_bars}:
            raise NotTradingDay(f"{requested.isoformat()} 코스피 종가가 없습니다. 휴장일이거나 아직 마감 전입니다.")
        target = requested
    quotes = []
    PRICE_SOURCE["naver"] = False
    PRICE_SOURCE["corrections"] = []
    PRICE_SOURCE["krxCloses"] = []
    PRICE_SOURCE["krx"] = False
    PRICE_SOURCE["krxPartial"] = False
    PRICE_SOURCE["krxApplied"] = {}
    PRICE_SOURCE["fxNaver"] = False
    PRICE_SOURCE["fx"] = None
    naver_ok: list[bool] = []
    krx_ok: list[bool] = []
    for spec in ASSETS:
        bars = extract_bars(frame, spec["ticker"])
        index_code = naver_prices.naver_index_code(spec["ticker"])
        code = naver_prices.naver_code(spec["ticker"]) or index_code
        if spec["ticker"] == "KRW=X":
            # 원/달러는 서울 하나은행 고시(네이버 마켓인덱스) 일별 계열 한 가지로 통일한다. 야후 KRW=X 는 UTC 일봉이라
            # 전일 기준이 어긋나 등락 부호가 바뀐 적이 있다(2026-12-02). 못 받으면 야후 값으로 계속한다.
            try:
                fx_bars = naver_prices.fetch_naver_fx()
                if len(fx_bars) >= 5:
                    # 하나은행 고시는 영업일 단위로 마지막 고시회차까지 이어지고 일별 목록의 마지막 행은 그 값을 따라 움직인다.
                    # 따라서 목록의 마지막 행(= 가장 최근 영업일)은 다음 영업일 행이 생기기 전까지 '잠정'이다. 현재 고시를 붙여 최신으로 맞춘다.
                    try:
                        fx_bars, fx_info = naver_prices.attach_fx_live(fx_bars, naver_prices.fetch_naver_fx_live())
                    except Exception as exc:  # noqa: BLE001
                        fx_info = None
                        log(f"원/달러 현재 고시를 받지 못해 일별 목록 값을 씁니다: {exc}")
                    first = fx_bars[0][0]
                    bars = [bar for bar in bars if bar[0] < first] + fx_bars
                    PRICE_SOURCE["fxNaver"] = True
                    # 기준일 행이 마지막 행이면 아직 다음 영업일 행이 없다 → 잠정(고시 진행 중)
                    PRICE_SOURCE["fx"] = {
                        "final": fx_bars[-1][0] > target,
                        "asOf": fx_bars[-1][0].isoformat(),
                        "round": (fx_info or {}).get("round"),
                        "checkedAt": datetime.now(KST).isoformat(timespec="seconds"),
                    }
            except Exception as exc:  # noqa: BLE001
                log(f"원/달러 네이버 고시를 받지 못해 Yahoo 값을 씁니다: {exc}")
        elif code:
            try:
                naver_bars = naver_prices.fetch_naver_bars(code, start, anchor, index=bool(index_code))
                bars, diffs = naver_prices.prefer_naver(bars, naver_bars)
                naver_ok.append(True)
                if not index_code:
                    bars, krx_applied = use_krx_close(spec, code, bars, anchor, target)
                    krx_ok.append(krx_applied)
                    PRICE_SOURCE["krxApplied"][spec["id"]] = krx_applied
                # 한 달 치가 모두 다를 수 있어 로그·data.json 에는 기준일 직전 일주일만 남긴다(나머지는 개수만)
                recent_from = (target - timedelta(days=7)).isoformat()
                recent = [diff for diff in diffs if diff["date"] >= recent_from]
                for diff in recent:
                    log(f"{spec['name']} {diff['date']} 종가 불일치: Yahoo {diff['yahoo']:,.0f} → 네이버 일봉 {diff['naver']:,.0f} 채택")
                    PRICE_SOURCE["corrections"].append({"id": spec["id"], **diff})
                if len(diffs) > len(recent):
                    log(f"{spec['name']} 그 이전 {len(diffs) - len(recent)}일도 Yahoo와 달라 네이버 일봉 값으로 바꿨습니다.")
            except Exception as exc:  # noqa: BLE001 - 네이버가 막히면 Yahoo 값으로 계속한다
                naver_ok.append(False)
                log(f"{spec['name']} 네이버 시세를 받지 못해 Yahoo 값을 씁니다: {exc}")
        if spec["ticker"] in US_TICKERS:
            # 미국 값은 D 16:30 KST 에 끝나 있는 세션(D 의 전날까지)만 쓴다. 다시 만드는 시각과 무관하게 같은 값이 나오게 하고,
            # 장중 봉(미국 정규장 중에 다시 만들면 D 의 부분 봉이 생긴다)이 섞이지 않게 한다.
            bars = us_bars_for_brief(bars, target)
        current, previous, history = bars_asof(bars, target)
        quotes.append(present_quote(spec, current, previous, history))
    PRICE_SOURCE["naver"] = bool(naver_ok) and all(naver_ok)
    PRICE_SOURCE["krx"] = bool(krx_ok) and all(krx_ok)
    PRICE_SOURCE["krxPartial"] = any(krx_ok) and not all(krx_ok)
    by_id = {quote["id"]: quote for quote in quotes}
    log("FRED와 BLS 일정을 가져옵니다.")
    macro = fetch_macro(target)
    releases = fetch_releases(target + timedelta(days=1))
    title = build_title(target, by_id["KS11"], by_id["005930"])
    summary = build_summary(target, by_id)
    try:
        insights_result = insights.brief_insights(target, by_id, releases)
    except Exception as exc:  # noqa: BLE001 - 인사이트 자료가 막혀도 브리핑 본문은 만든다
        log(f"인사이트 계산 실패: {exc}")
        insights_result = {"items": [], "missing": [], "errors": [type(exc).__name__]}
    post = build_post(target, by_id, macro, releases, title, summary, insights_result)
    fonts = load_fonts()
    out_dir = out_root / target.isoformat()
    out_dir.mkdir(parents=True, exist_ok=True)
    short = f"{target.month}월 {target.day}일"
    sub = f"{short} 종가 기준 · 빨강 ▲ 상승 · 파랑 ▼ 하락"
    render_line_chart(
        out_dir / "01_kospi_kosdaq.png",
        "코스피·코스닥 한 달 추이",
        sub,
        [by_id["KS11"], by_id["KQ11"]],
        fonts,
    )
    render_line_chart(
        out_dir / "02_samsung_skhynix.png",
        "삼성전자·SK하이닉스 한 달 추이",
        sub,
        [by_id["005930"], by_id["000660"]],
        fonts,
    )
    render_line_chart(
        out_dir / "03_us_fx_yield.png",
        "미국 증시·환율·금리 한 달 추이",
        sub,
        [by_id["GSPC"], by_id["IXIC"], by_id["SOX"], by_id["KRW"], by_id["TNX"]],
        fonts,
    )
    render_table(
        out_dir / "04_daily_table.png",
        f"한눈에 보는 마감 성적",
        f"{short} 마감 · 빨강 ▲ 상승 · 파랑 ▼ 하락",
        quotes,
        fonts,
    )
    snapshot = build_snapshot(target, quotes, macro, releases, title)
    snapshot["excerpt"] = build_excerpt(summary)
    snapshot["summary"] = [plain_inline(line) for line in summary]
    snapshot["summaryMarkdown"] = summary
    snapshot.pop("_by_id", None)
    snapshot["insights"] = {
        "items": [{key: item[key] for key in ("key", "category", "label", "title", "text", "number", "asOf", "tone")} for item in insights_result.get("items", [])],
        "missing": insights_result.get("missing", []),
    }
    try:
        technical_result = technical.build_for_brief(target)
    except Exception as exc:  # noqa: BLE001 - 지표 계산이 막혀도 브리핑 본문은 남긴다
        log(f"기술적 분석 계산 실패: {exc}")
        technical_result = technical.empty_report(target)
    snapshot["technical"] = technical_result
    (out_dir / "post.md").write_text(post, encoding="utf-8")
    (out_dir / "data.json").write_text(json.dumps(snapshot, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    log(f"저장: {out_dir}")
    return {"date": target.isoformat(), "dir": str(out_dir), "title": title}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="하루 시황 브리프를 생성합니다.")
    parser.add_argument("--date", help="YYYY-MM-DD. 없으면 오늘(한국시간) 이전의 최근 코스피 거래일.")
    parser.add_argument("--out", required=True, help="날짜 폴더를 만들 상위 디렉터리.")
    args = parser.parse_args(argv)
    out_root = Path(args.out)
    try:
        with file_lock(out_root / ".generate.lock"):
            result = generate(args.date, out_root)
    except NotTradingDay as exc:
        print(json.dumps({"ok": False, "reason": "not_trading_day", "message": str(exc)}, ensure_ascii=False))
        return 2
    except Exception as exc:
        log(traceback.format_exc())
        print(json.dumps({"ok": False, "reason": "error", "message": str(exc)}, ensure_ascii=False))
        return 1
    print(json.dumps({"ok": True, **result}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
