"""한국 종목 종가: KRX 정규장 종가(15:30 동시호가 체결가)를 기준으로 쓴다(v19.2, 아래 'KRX 정규장 종가' 절).
v19.1 까지는 네이버 금융 일봉 종가를 썼는데 그 종가는 15:30 이후 시간외·NXT 체결이 섞여 시각마다 바뀐다.
다음은 v19.1 까지의 설명이다 — 네이버 금융(KRX 체결 기준) 일봉. Yahoo 일봉이 장 마감 동시호가 반영 전 값을 가지는 일이 있어
(2026-11-30 삼성전자 Yahoo 191,700 ↔ KRX 종가 191,100) 한국 종목은 네이버를 우선하고 Yahoo 는 대체용으로만 쓴다.
종가와 전일 종가는 모두 이 일봉 한 계열에서 가져온다(/basic 의 '전일 대비'는 통합 시세 기준이라 쓰지 않는다)."""

from __future__ import annotations

import re
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import requests

BASIC_URL = "https://m.stock.naver.com/api/stock/{code}/basic"
CHART_URL = "https://api.stock.naver.com/chart/domestic/item/{code}/day"
INDEX_CHART_URL = "https://api.stock.naver.com/chart/domestic/index/{code}/day"
MINUTE_URL = "https://api.stock.naver.com/chart/domestic/item/{code}/minute"
INDEX_CODES = {"^KS11": "KOSPI", "^KQ11": "KOSDAQ"}
_KR = re.compile(r"^([0-9A-Z]{6})\.(KS|KQ)$")
HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; magam-brief)", "Accept": "application/json"}


def naver_code(ticker: str) -> str | None:
    m = _KR.match(ticker.upper())
    return m.group(1) if m else None


def naver_index_code(ticker: str) -> str | None:
    """코스피·코스닥 지수의 네이버 일봉 코드(KOSPI/KOSDAQ). 그 밖의 티커는 None."""
    return INDEX_CODES.get(ticker.upper())


def parse_rows(rows: list[dict]) -> list[tuple[date, float]]:
    bars: list[tuple[date, float]] = []
    for row in rows:
        try:
            day = datetime.strptime(str(row["localDate"]), "%Y%m%d").date()
            close = float(row["closePrice"])
        except (KeyError, ValueError, TypeError):
            continue
        if close > 0:
            bars.append((day, close))
    bars.sort(key=lambda item: item[0])
    return bars


def fetch_naver_bars(code: str, start: date, end_inclusive: date, timeout: int = 15, index: bool = False) -> list[tuple[date, float]]:
    response = requests.get(
        (INDEX_CHART_URL if index else CHART_URL).format(code=code),
        params={"startDateTime": start.strftime("%Y%m%d"), "endDateTime": end_inclusive.strftime("%Y%m%d")},
        headers=HEADERS,
        timeout=timeout,
    )
    response.raise_for_status()
    rows = response.json()
    if not isinstance(rows, list):
        raise RuntimeError("네이버 일봉 형식이 예상과 다릅니다.")
    bars = parse_rows(rows)
    if not bars:
        raise RuntimeError("네이버 일봉이 비어 있습니다.")
    return bars


def prefer_naver(
    yahoo: list[tuple[date, float]], naver: list[tuple[date, float]], tolerance: float = 0.5
) -> tuple[list[tuple[date, float]], list[dict]]:
    """두 소스가 다르면 네이버(KRX) 값을 채택한다. (합친 일봉, 달랐던 날의 목록)을 돌려준다."""
    merged = dict(yahoo)
    diffs: list[dict] = []
    for day, close in naver:
        old = merged.get(day)
        if old is not None and abs(old - close) > tolerance:
            diffs.append({"date": day.isoformat(), "yahoo": old, "naver": close})
        merged[day] = close
    return sorted(merged.items(), key=lambda item: item[0]), diffs


def official_change(bars: list[tuple[date, float]], day: date) -> tuple[float, float, date] | None:
    """KRX 일봉만으로 (종가, 전일 종가, 전일 날짜)를 돌려준다. 등락의 기준은 항상 같은 일봉 계열의 직전 봉이다.
    네이버 /basic 의 '전일 대비'(compareToPreviousClosePrice, polling 의 pcv)는 NXT 포함 통합 시세 기준이라
    KRX 종가와 다른 날이 있어(2026-12-01 삼성전자 pcv 191,700 ↔ 일봉 11/30 종가 191,100) 쓰지 않는다."""
    ordered = sorted(bars, key=lambda item: item[0])
    idx = next((i for i, (d, _) in enumerate(ordered) if d == day), None)
    if idx is None or idx == 0:
        return None
    return ordered[idx][1], ordered[idx - 1][1], ordered[idx - 1][0]


# ── KRX 정규장 종가(v19.2) ────────────────────────────────────────────────
# 네이버 일봉(통합 시세)의 종가는 15:30 이후 시간외 단일가·NXT 체결(~20:00)이 섞여 같은 날 값이 시각마다 바뀐다.
# 2026-12-11 삼성전자: 일봉 179,500 ↔ KRX 15:30 종가 175,900. KRX 종가는 15:30 동시호가 체결가로, 이후 바뀌지 않는다.
# 네이버 분봉의 15:30 봉이 그 체결가이고 야후 일봉 종가와 14/14 일치했다(PR 설명 참고).
CLOSE_BAR = "1530"
LATE_CLOSE_BAR = "1630"  # 수능일처럼 장이 한 시간 늦게 닫는 날의 동시호가 봉
LATE_CLOSE_VOLUME_RATIO = 3.0
KRX_LOOKBACK_DAYS = 14
KRX_MAX_GAP = 0.05  # 일봉 종가와 5% 넘게 다르면(배당 조정 등) 덮어쓰지 않는다
_KRX_CACHE: dict[tuple[str, date], dict[date, float]] = {}


def parse_krx_closes(rows: object) -> dict[date, float]:
    """분봉에서 날짜별 KRX 정규장 종가(동시호가 봉)를 꺼낸다.
    보통 15:30 봉이다. 장이 늦게 닫는 날은 16:30 봉이 15:30 봉보다 거래량이 훨씬 커서(동시호가) 그 봉을 쓴다.
    15:30 봉이 없으면 그 날은 비운다(16:30 NXT 체결을 종가로 오인하지 않는다)."""
    if not isinstance(rows, list):
        return {}
    bars: dict[date, dict[str, tuple[float, float]]] = {}
    for row in rows:
        try:
            stamp = str(row["localDateTime"])
            hhmm = stamp[8:12]
            if hhmm not in (CLOSE_BAR, LATE_CLOSE_BAR):
                continue
            day = datetime.strptime(stamp[:8], "%Y%m%d").date()
            price = float(row["currentPrice"])
            volume = float(row.get("accumulatedTradingVolume") or 0)
        except (KeyError, ValueError, TypeError):
            continue
        if price > 0:
            bars.setdefault(day, {})[hhmm] = (price, volume)
    out: dict[date, float] = {}
    for day, found in bars.items():
        regular = found.get(CLOSE_BAR)
        late = found.get(LATE_CLOSE_BAR)
        if regular is None:
            continue
        if late is not None and late[1] > regular[1] * LATE_CLOSE_VOLUME_RATIO:
            out[day] = late[0]
        else:
            out[day] = regular[0]
    return out


def fetch_krx_closes(code: str, end_inclusive: date, lookback_days: int = KRX_LOOKBACK_DAYS, timeout: int = 25) -> dict[date, float]:
    """한국 종목의 최근 KRX 정규장 종가(날짜 → 가격). 네이버 분봉이 보관하는 최근 영업일(약 7일)만 있다.
    같은 프로세스에서 같은 요청은 한 번만 받는다."""
    key = (code, end_inclusive)
    if key in _KRX_CACHE:
        return _KRX_CACHE[key]
    start = end_inclusive - timedelta(days=lookback_days)
    response = requests.get(
        MINUTE_URL.format(code=code),
        params={"startDateTime": start.strftime("%Y%m%d") + "0900", "endDateTime": end_inclusive.strftime("%Y%m%d") + "2000"},
        headers=HEADERS,
        timeout=timeout,
    )
    response.raise_for_status()
    closes = parse_krx_closes(response.json())
    if not closes:
        raise RuntimeError("네이버 분봉에서 KRX 종가를 찾지 못했습니다.")
    _KRX_CACHE[key] = closes
    return closes


def krx_applicable(bars: list[tuple[date, float]], closes: dict[date, float], target: date) -> bool:
    """target 과 그 직전 봉이 모두 KRX 종가를 가졌는가(등락의 두 끝이 같은 기준이어야 한다)."""
    days = sorted(day for day, _ in bars if day <= target)
    return len(days) >= 2 and days[-1] == target and target in closes and days[-2] in closes


def apply_krx_closes(
    bars: list[tuple[date, float]], closes: dict[date, float], target: date | None = None
) -> tuple[list[tuple[date, float]], list[dict]]:
    """일봉 종가를 KRX 정규장 종가로 바꾼다. (바꾼 일봉, 달랐던 날의 목록 [{date, daily, krx}])을 돌려준다.
    target 이 있으면 target 과 그 직전 봉이 모두 KRX 종가를 가질 때만 바꾼다(등락의 두 끝이 같은 기준이어야 해서)."""
    ordered = sorted(bars, key=lambda item: item[0])
    if target is not None and not krx_applicable(ordered, closes, target):
        return ordered, []
    out: list[tuple[date, float]] = []
    diffs: list[dict] = []
    for day, close in ordered:
        krx = closes.get(day)
        if krx is not None and abs(krx - close) > 0.5 and abs(krx - close) <= close * KRX_MAX_GAP:
            diffs.append({"date": day.isoformat(), "daily": close, "krx": krx})
            out.append((day, krx))
        else:
            out.append((day, close))
    return out, diffs


def apply_krx_closes_ohlc(rows: list[dict], closes: dict[date, float]) -> list[dict]:
    """parse_ohlc 형식 행의 종가를 KRX 정규장 종가로 바꾼다(고가·저가 범위를 벗어나면 넓힌다)."""
    out: list[dict] = []
    for row in rows:
        krx = closes.get(row["date"])
        if krx is not None and abs(krx - row["close"]) > 0.5 and abs(krx - row["close"]) <= row["close"] * KRX_MAX_GAP:
            row = {**row, "close": krx, "high": max(row["high"], krx), "low": min(row["low"], krx)}
        out.append(row)
    return out


def parse_ohlc(rows: list[dict]) -> list[dict]:
    """일봉 행에서 시가·고가·저가·종가를 함께 꺼낸다(고가·저가가 없는 행은 건너뛴다)."""
    out: list[dict] = []
    for row in rows:
        try:
            day = datetime.strptime(str(row["localDate"]), "%Y%m%d").date()
            item = {
                "date": day,
                "open": float(row["openPrice"]),
                "high": float(row["highPrice"]),
                "low": float(row["lowPrice"]),
                "close": float(row["closePrice"]),
            }
        except (KeyError, ValueError, TypeError):
            continue
        if item["close"] > 0 and item["high"] >= item["low"] > 0:
            out.append(item)
    out.sort(key=lambda item: item["date"])
    return out


def fetch_naver_ohlc(code: str, start: date, end_inclusive: date, timeout: int = 15, index: bool = False) -> list[dict]:
    response = requests.get(
        (INDEX_CHART_URL if index else CHART_URL).format(code=code),
        params={"startDateTime": start.strftime("%Y%m%d"), "endDateTime": end_inclusive.strftime("%Y%m%d")},
        headers=HEADERS,
        timeout=timeout,
    )
    response.raise_for_status()
    rows = response.json()
    if not isinstance(rows, list):
        raise RuntimeError("네이버 일봉 형식이 예상과 다릅니다.")
    return parse_ohlc(rows)


# ───────────── 네이버 마켓인덱스(환율·유가·달러지수·미국채) 일별 시세 ─────────────
# https://api.stock.naver.com/marketindex/{exchange|energy|bond}/{코드}/prices — 일별 확정 시세. 한 판에 최대 60개.
# 원/달러(FX_USDKRW)는 하나은행 고시 환율이며 전일 대비도 이 일별 계열의 직전 행이다(야후 KRW=X 는 UTC 기준 일봉이라 서울 고시와 날짜가 어긋난다).
MARKET_URL = "https://api.stock.naver.com/marketindex/{kind}/{code}/prices"
ET_ZONE = ZoneInfo("America/New_York")


def _num(value: object) -> float | None:
    try:
        return float(str(value).replace(",", "").strip())
    except (TypeError, ValueError):
        return None


def parse_market_rows(rows: object) -> list[dict]:
    """일별 행 → [{date, ts(없으면 None), close, open, high, low, flat}] 오름차순.
    localTradedAt 이 시각을 가지면 미국 동부 날짜로, 날짜뿐이면 그대로 쓴다. flat 은 값이 정체된 행(보합·시고저종 동일)이다."""
    out: list[dict] = []
    if not isinstance(rows, list):
        return out
    for row in rows:
        if not isinstance(row, dict):
            continue
        close = _num(row.get("closePrice"))
        stamp = str(row.get("localTradedAt") or "")
        if close is None or close <= 0 or not stamp:
            continue
        ts: datetime | None = None
        try:
            if len(stamp) <= 10:
                day = date.fromisoformat(stamp)
            else:
                ts = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
                day = ts.astimezone(ET_ZONE).date() if ts.tzinfo else ts.date()
        except ValueError:
            continue
        o, h, lo = _num(row.get("openPrice")), _num(row.get("highPrice")), _num(row.get("lowPrice"))
        chg = _num(row.get("fluctuations"))
        flat = bool(chg == 0 and o is not None and o == h == lo == close)
        out.append({"date": day, "ts": ts, "close": close, "open": o, "high": h, "low": lo, "flat": flat})
    out.sort(key=lambda r: r["date"])
    return out


def fetch_naver_market(kind: str, code: str, size: int = 40, timeout: int = 15) -> list[dict]:
    response = requests.get(MARKET_URL.format(kind=kind, code=code), params={"page": 1, "pageSize": size}, headers=HEADERS, timeout=timeout)
    response.raise_for_status()
    rows = parse_market_rows(response.json())
    if not rows:
        raise RuntimeError(f"네이버 마켓인덱스 {code} 가 비어 있습니다.")
    return rows


def fetch_naver_fx(size: int = 60) -> list[tuple[date, float]]:
    """원/달러 하나은행 고시 일별 종가 [(날짜, 환율)]. 오늘 행은 장중 고시일 수 있다."""
    return [(r["date"], r["close"]) for r in fetch_naver_market("exchange", "FX_USDKRW", size)]


FX_LIVE_URL = "https://api.stock.naver.com/marketindex/exchange/FX_USDKRW"
FX_LIVE_BASE = "https://api.stock.naver.com/marketindex/exchange/{code}"


def parse_fx_live(body: object) -> dict | None:
    """원/달러 현재 고시(하나은행 고시회차). 일별 목록(/prices)은 고시 회차보다 늦게 갱신돼 소수점이 다른 값을 줄 수 있으므로
    오늘 값은 이 응답의 closePrice·fluctuations(부호 포함)·fluctuationsRatio 를 그대로 쓴다. 반올림하지 않는다.
    예) {"closePrice": "1,324.60", "fluctuations": "-4.40", "fluctuationsRatio": "-0.33"} → 전일 종가 1,329.00."""
    info = body.get("exchangeInfo") if isinstance(body, dict) else None
    if not isinstance(info, dict):
        return None
    price, change, ratio = _num(info.get("closePrice")), _num(info.get("fluctuations")), _num(info.get("fluctuationsRatio"))
    stamp = str(info.get("localTradedAt") or "")
    if price is None or price <= 0 or change is None or len(stamp) < 10:
        return None
    try:
        ts = datetime.fromisoformat(stamp)
        day = ts.date() if len(stamp) > 10 else date.fromisoformat(stamp)
    except ValueError:
        return None
    return {"price": price, "change": change, "ratio": ratio, "prevClose": round(price - change, 4), "date": day, "ts": ts if len(stamp) > 10 else None, "round": info.get("degreeCount"), "status": info.get("marketStatus")}


def fetch_naver_fx_live(timeout: int = 15, code: str = "FX_USDKRW") -> dict:
    """하나은행 현재 고시. code=FX_USDKRW(원/달러), FX_JPYKRW(원/100엔)."""
    response = requests.get(FX_LIVE_BASE.format(code=code), headers=HEADERS, timeout=timeout)
    response.raise_for_status()
    live = parse_fx_live(response.json())
    if not live:
        raise RuntimeError("네이버 원/달러 고시 응답 형식이 예상과 다릅니다.")
    return live


def attach_fx_live(rows: list[tuple[date, float]], live: dict | None) -> tuple[list[tuple[date, float]], dict | None]:
    """일별 목록(/prices)에 현재 고시(live)를 붙인다. 두 출처를 섞어 값이 어긋나지 않게 하는 게 목적.

    · 하나은행 고시의 '날짜'는 영업일이다. 자정이 지나도 같은 영업일의 고시회차가 이어지고(2026-12-03 00:22 에도 12/2 행의 회차),
      목록의 마지막 행(12/2)은 이 현재 고시와 같은 값을 따라 움직인다. 그래서 live.date(자정 이후면 12/3)를 새 날짜로 붙이면
      같은 값이 두 행으로 갈라진다(전일이 어긋나 −0.02% 같은 값이 나옴).
    · live.prevClose(= 현재값 − 등락) 가 목록의 어느 행 종가와 같은지로 영업일을 정한다.
        직전 행 종가와 같으면 그 마지막 행이 현재 영업일 → 마지막 행 값을 현재 고시로 바꾼다.
        마지막 행 종가와 같으면 새 영업일이 시작된 것 → live.date 로 한 행 붙인다.
        어느 쪽도 아니면(목록이 아직 못 따라옴) 마지막 행을 바꾸되 info["matched"]=False 로 표시한다.
    돌려주는 info: price, change, ratio(고시 등락률 그대로), prevClose(= price − change), date(영업일), round, status, matched, final(False=고시 진행 중).
    live 가 없으면 (rows, None)."""
    if not live or not rows:
        return rows, None
    price, prev = float(live["price"]), float(live["prevClose"])
    out = list(rows)
    matched = True
    if len(out) >= 2 and abs(out[-2][1] - prev) < 0.005:
        day = out[-1][0]
        out[-1] = (day, price)
    elif abs(out[-1][1] - prev) < 0.005 and live["date"] > out[-1][0]:
        day = live["date"]
        out.append((day, price))
    else:
        matched = False
        day = out[-1][0]
        out[-1] = (day, price)
    info = {
        "price": price,
        "change": float(live["change"]),
        "ratio": live.get("ratio"),
        "prevClose": prev,
        "date": day,
        "round": live.get("round"),
        "status": live.get("status"),
        "matched": matched,
        "ts": live.get("ts"),
    }
    return out, info
