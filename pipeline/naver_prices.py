"""한국 종목 종가: 네이버 금융(KRX 체결 기준) 일봉. Yahoo 일봉이 장 마감 동시호가 반영 전 값을 가지는 일이 있어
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


# ── 일봉 스냅샷(v19.2) ──────────────────────────────────────────────────────
# 네이버 일봉의 '오늘 봉' 종가는 15:30 이후 시간외·NXT 체결로 20:00 까지 계속 움직인다. 한 번 만드는 동안 소비자(홈 타일·헤드라인·
# 기술적 분석·인사이트)가 각자 받으면 같은 날 다른 값을 보게 된다(v18 라이브 QA: 172,900 / 172,800 / 172,700).
# 그래서 종목·지수마다 일봉 JSON 을 한 프로세스에서 딱 한 번만 받아(daily_rows) 모두가 그 행을 나눠 쓴다.
SNAPSHOT_DAYS = 600  # 기술적 분석(약 520일)까지 한 번에 덮는다
_DAILY: dict[tuple[str, bool], tuple[date, list[dict]]] = {}
_DAILY_READS: dict[tuple[str, bool], int] = {}


def reset_daily_snapshot() -> None:
    """테스트와 새 생성 시작용. 다음 daily_rows 가 다시 받는다."""
    _DAILY.clear()
    _DAILY_READS.clear()


def daily_read_count(code: str, index: bool = False) -> int:
    return _DAILY_READS.get((code, index), 0)


def daily_rows(code: str, end_inclusive: date, index: bool = False, timeout: int = 15) -> list[dict]:
    """네이버 일봉 원본 행(오래된 → 최신). 프로세스 안에서 (코드, 지수 여부)마다 한 번만 받고, 요청한 끝 날짜가 받아 둔 끝 날짜보다
    이틀 넘게 뒤일 때만 다시 받는다(한 번의 생성에서는 일어나지 않는다)."""
    key = (code, index)
    cached = _DAILY.get(key)
    if cached and end_inclusive <= cached[0] + timedelta(days=1):
        return cached[1]
    end = end_inclusive + timedelta(days=1)
    response = requests.get(
        (INDEX_CHART_URL if index else CHART_URL).format(code=code),
        params={"startDateTime": (end_inclusive - timedelta(days=SNAPSHOT_DAYS)).strftime("%Y%m%d"), "endDateTime": end.strftime("%Y%m%d")},
        headers=HEADERS,
        timeout=timeout,
    )
    response.raise_for_status()
    rows = response.json()
    if not isinstance(rows, list):
        raise RuntimeError("네이버 일봉 형식이 예상과 다릅니다.")
    _DAILY[key] = (end_inclusive, rows)
    _DAILY_READS[key] = _DAILY_READS.get(key, 0) + 1
    return rows


def rows_between(rows: list[dict], start: date, end_inclusive: date) -> list[dict]:
    out = []
    for row in rows:
        try:
            day = datetime.strptime(str(row["localDate"]), "%Y%m%d").date()
        except (KeyError, ValueError, TypeError):
            continue
        if start <= day <= end_inclusive:
            out.append(row)
    return out


def fetch_naver_bars(code: str, start: date, end_inclusive: date, timeout: int = 15, index: bool = False) -> list[tuple[date, float]]:
    rows = rows_between(daily_rows(code, end_inclusive, index=index, timeout=timeout), start, end_inclusive)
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
    return parse_ohlc(rows_between(daily_rows(code, end_inclusive, index=index, timeout=timeout), start, end_inclusive))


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
