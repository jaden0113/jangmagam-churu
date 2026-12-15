"""차트 기술적 분석 (1차).

일봉으로 이동평균, RSI, MACD, 볼린저밴드, 거래량, 스윙 지지·저항을 계산하고
판정 문장은 아래 상수만 보고 템플릿으로 만든다. LLM 호출은 없다.
피보나치 되돌림과 일목균형표는 2차라 여기서 계산하지 않는다.

국내 시세는 pykrx → yfinance → naver_prices(OHLCV) 순으로 받고,
어느 경로가 성공했는지는 결과의 source 에 남긴다. 미국은 yfinance 만 쓴다.
한 종목이 모두 실패하면 그 종목만 ``데이터 없음`` 이고 나머지는 계속한다.
"""

from __future__ import annotations

import contextlib
import io
import math
import sys
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from datetime import date, datetime, time, timedelta
from decimal import Decimal, ROUND_HALF_UP
from zoneinfo import ZoneInfo

import market_calendar
import naver_prices

KST = ZoneInfo("Asia/Seoul")

# ── 판정·점수. 문장과 테스트는 이 블록만 본다. ──────────────────────────────
MA_PERIODS = (20, 60, 120, 200)
MA_CROSS_PAIRS = ((20, 60), (60, 120))
MA_CROSS_WINDOW = 5
RSI_PERIOD = 14
RSI_OVERBOUGHT = 70.0
RSI_OVERSOLD = 30.0
MACD_FAST, MACD_SLOW, MACD_SIGNAL = 12, 26, 9
MACD_CROSS_WINDOW = 3
BB_PERIOD = 20
BB_K = 2.0
BB_LOOKBACK = 120
VOLUME_AVG = 20
VOLUME_SURGE = 1.5
VOLUME_DRY = 0.7
SWING_WINDOW = 60
SWING_WING = 2
MIN_BARS = 60
FULL_BARS = 200
LOOKBACK_CALENDAR_DAYS = 520
KR_CLOSE = time(15, 30)
FETCH_TIMEOUT_SEC = 45

# 이평 크로스가 MACD 신호선 교차보다 우선하고, 둘 다 RSI 극단보다 위다.
# 단계 간격은 재발생 가산(최대 RECENCY_BONUS_MAX)보다 크다.
SIGNAL_SCORES = {
    "ma_cross": 400,
    "macd_cross": 300,
    "rsi_extreme": 200,
    "bb_break": 100,
    "volume_surge": 50,
}
RECENCY_BONUS_MAX = 4

# 방향 +1 상승, -1 하락, 0 중립.
# 추세의 횡보, RSI 50, MACD 히스토그램 0, 볼린저 %b 0.5 는 0.
# RSI 70/30 은 극단 신호이고, 방향 자체는 50 기준으로 본다.
# 볼린저 방향은 %b 가 중심(0.5) 위인지다. 수축·확장은 방향이 아니다.
# 0 이 아닌 방향이 모두 같으면 일치. 섞이거나 전부 0 이면 엇갈림.
DISCLAIMER = "기술적 지표는 참고용이며 매매 권유가 아닙니다."
MISSING = "데이터 없음"

TICKERS: list[dict] = [
    {"id": "KS11", "name": "코스피", "market": "KR", "kind": "index", "digits": 2, "pykrx": "1001", "yf": "^KS11", "naver": "KOSPI", "index": True},
    {"id": "KQ11", "name": "코스닥", "market": "KR", "kind": "index", "digits": 2, "pykrx": "2001", "yf": "^KQ11", "naver": "KOSDAQ", "index": True},
    {"id": "005930", "name": "삼성전자", "market": "KR", "kind": "krw", "digits": 0, "pykrx": "005930", "yf": "005930.KS", "naver": "005930", "index": False},
    {"id": "000660", "name": "SK하이닉스", "market": "KR", "kind": "krw", "digits": 0, "pykrx": "000660", "yf": "000660.KS", "naver": "000660", "index": False},
    {"id": "GSPC", "name": "S&P 500", "market": "US", "kind": "index", "digits": 2, "yf": "^GSPC"},
    {"id": "IXIC", "name": "나스닥", "market": "US", "kind": "index", "digits": 2, "yf": "^IXIC"},
    {"id": "SOX", "name": "필라델피아 반도체", "market": "US", "kind": "index", "digits": 2, "yf": "^SOX"},
    {"id": "NVDA", "name": "엔비디아", "market": "US", "kind": "usd", "digits": 2, "yf": "NVDA"},
]
TICKER_BY_ID = {item["id"]: item for item in TICKERS}


def log(message: str) -> None:
    print(f"[technical] {message}", file=sys.stderr, flush=True)


def dround(value: float, digits: int) -> float:
    quant = Decimal("1").scaleb(-digits)
    return float(Decimal(str(float(value))).quantize(quant, rounding=ROUND_HALF_UP))


def fmt_num(value: float, digits: int) -> str:
    rounded = dround(value, digits)
    if digits <= 0:
        return f"{rounded:,.0f}"
    return f"{rounded:,.{digits}f}"


def fmt_price(value: float, kind: str, digits: int) -> str:
    body = fmt_num(value, digits)
    if kind == "krw":
        return f"{body}원"
    if kind == "usd":
        return f"${body}"
    return body


def fmt_signed(value: float, digits: int) -> str:
    rounded = dround(value, digits)
    body = fmt_num(abs(rounded), digits)
    if rounded > 0:
        return f"+{body}"
    if rounded < 0:
        return f"-{body}"
    return fmt_num(0, digits)


def fmt_rsi(value: float) -> str:
    shown = dround(value, 1)
    crosses_bound = (shown >= RSI_OVERBOUGHT) != (value >= RSI_OVERBOUGHT) or (shown <= RSI_OVERSOLD) != (value <= RSI_OVERSOLD)
    if crosses_bound:
        return f"{dround(value, 2):.2f}"
    return f"{shown:.1f}"


def source_order(spec: dict) -> list[str]:
    if spec["market"] == "KR":
        return ["pykrx", "yfinance", "naver"]
    return ["yfinance"]


def _last_day(bars: list) -> date | None:
    return getattr(bars[-1], "day", None) if bars else None


def select_bars(candidates: list[tuple[str, list, bool]]) -> tuple[str, list, bool] | None:
    """우선순위대로 이미 정렬된 후보에서 고른다. 200일 이상인 후보가 있으면 그 안에서, 없으면 60일 이상인 후보 안에서 고른다.
    그 안에서는 마지막 봉이 가장 최근인 소스가 먼저이고, 같으면 우선순위가 앞선 소스다.
    (v19.2: 야후가 코스피 12/14 봉의 종가를 비워 두면 마지막 봉이 12/11 로 끝나는데도 첫 소스라서 그대로 골랐다.)"""
    for minimum in (FULL_BARS, MIN_BARS):
        pool = [item for item in candidates if len(item[1]) >= minimum]
        if not pool:
            continue
        days = [day for day in (_last_day(item[1]) for item in pool) if day is not None]
        newest = max(days) if days else None
        for item in pool:
            if newest is None or _last_day(item[1]) == newest:
                return item
    return None


def expected_last_session(market: str, target: date, now: datetime) -> date:
    """session_limit 이하에서 가장 최근 거래일. 소스의 마지막 봉이 이 날짜에 못 미치면 덜 갱신된 소스다."""
    day = session_limit(market, target, now)
    for _ in range(10):
        if _trading_day(market, day):
            return day
        day -= timedelta(days=1)
    return day


@dataclass(frozen=True)
class Bar:
    day: date
    open: float
    high: float
    low: float
    close: float
    volume: float | None


def session_limit(market: str, target: date, now: datetime) -> date:
    """브리핑 날짜에 넣는 마지막 확정 세션.

    한국은 target 당일. 다만 그 날이 오늘이고 15:30 KST 이전이면 당일 봉은 아직이라 뺀다.
    미국은 target 전일까지다(한국 16:30 브리핑에는 그날 미국 장이 열리기 전).
    """
    if market == "US":
        return target - timedelta(days=1)
    now_kst = now.astimezone(KST)
    if target == now_kst.date() and now_kst.time() < KR_CLOSE:
        return target - timedelta(days=1)
    return target


def _trading_day(market: str, day: date) -> bool:
    if not market_calendar.covered(day):
        return day.weekday() < 5
    if market == "KR":
        return market_calendar.is_kr_trading_day(day)
    return market_calendar.is_us_trading_day(day)


def clip_bars(bars: list[Bar], market: str, target: date, now: datetime) -> list[Bar]:
    limit = session_limit(market, target, now)
    kept: dict[date, Bar] = {}
    for bar in bars:
        if bar.day > limit or not _trading_day(market, bar.day):
            continue
        if not all(math.isfinite(x) for x in (bar.high, bar.low, bar.close)):
            continue
        if bar.close <= 0 or bar.low <= 0 or bar.high < bar.low:
            continue
        if bar.close > bar.high or bar.close < bar.low:
            continue
        kept[bar.day] = bar
    return [kept[day] for day in sorted(kept)]


def sma_series(values: list[float], period: int) -> list[float | None]:
    out: list[float | None] = [None] * len(values)
    if period <= 0 or len(values) < period:
        return out
    total = sum(values[:period])
    out[period - 1] = total / period
    for i in range(period, len(values)):
        total += values[i] - values[i - period]
        out[i] = total / period
    return out


def ema_series(values: list[float], period: int) -> list[float | None]:
    """첫 EMA 는 처음 period 개의 단순평균. 그 뒤는 k=2/(period+1)."""
    out: list[float | None] = [None] * len(values)
    if period <= 0 or len(values) < period:
        return out
    k = 2 / (period + 1)
    prev = sum(values[:period]) / period
    out[period - 1] = prev
    for i in range(period, len(values)):
        prev = values[i] * k + prev * (1 - k)
        out[i] = prev
    return out


def rsi_series(values: list[float], period: int = RSI_PERIOD) -> list[float | None]:
    """Wilder RSI. 첫 평균은 처음 period 개 변화의 단순평균, 이후는 Wilder 평활."""
    out: list[float | None] = [None] * len(values)
    if len(values) < period + 1:
        return out
    gain = 0.0
    loss = 0.0
    for i in range(1, period + 1):
        delta = values[i] - values[i - 1]
        if delta >= 0:
            gain += delta
        else:
            loss -= delta
    gain /= period
    loss /= period
    out[period] = _rsi_from_avgs(gain, loss)
    for i in range(period + 1, len(values)):
        delta = values[i] - values[i - 1]
        gain = (gain * (period - 1) + max(delta, 0.0)) / period
        loss = (loss * (period - 1) + max(-delta, 0.0)) / period
        out[i] = _rsi_from_avgs(gain, loss)
    return out


def _rsi_from_avgs(gain: float, loss: float) -> float:
    if loss == 0:
        return 50.0 if gain == 0 else 100.0
    return 100 - 100 / (1 + gain / loss)


def macd_series(values: list[float]) -> tuple[list[float | None], list[float | None], list[float | None]]:
    fast = ema_series(values, MACD_FAST)
    slow = ema_series(values, MACD_SLOW)
    line: list[float | None] = [None if fast[i] is None or slow[i] is None else fast[i] - slow[i] for i in range(len(values))]
    valid = [i for i, value in enumerate(line) if value is not None]
    signal: list[float | None] = [None] * len(values)
    hist: list[float | None] = [None] * len(values)
    if len(valid) < MACD_SIGNAL:
        return line, signal, hist
    vals = [line[i] for i in valid]
    k = 2 / (MACD_SIGNAL + 1)
    prev = sum(vals[:MACD_SIGNAL]) / MACD_SIGNAL
    signal[valid[MACD_SIGNAL - 1]] = prev
    hist[valid[MACD_SIGNAL - 1]] = vals[MACD_SIGNAL - 1] - prev
    for j in range(MACD_SIGNAL, len(vals)):
        prev = vals[j] * k + prev * (1 - k)
        idx = valid[j]
        signal[idx] = prev
        hist[idx] = line[idx] - prev
    return line, signal, hist


def bollinger_at(values: list[float], index: int, period: int = BB_PERIOD, k: float = BB_K) -> dict | None:
    """모집단 표준편차(n) 볼린저. index 끝점 포함 직전 period 개."""
    if index < period - 1:
        return None
    window = values[index - period + 1 : index + 1]
    mid = sum(window) / period
    var = sum((item - mid) ** 2 for item in window) / period
    sd = math.sqrt(var)
    upper = mid + k * sd
    lower = mid - k * sd
    width = upper - lower
    pct_b = None if width == 0 else (values[index] - lower) / width
    bandwidth = None if mid == 0 else width / mid
    return {"mid": mid, "upper": upper, "lower": lower, "pctB": pct_b, "bandwidth": bandwidth}


def percentile_linear(values: list[float], pct: float) -> float:
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    rank = (len(ordered) - 1) * (pct / 100)
    lo = int(rank)
    hi = min(lo + 1, len(ordered) - 1)
    weight = rank - lo
    return ordered[lo] * (1 - weight) + ordered[hi] * weight


def band_state(bandwidths: list[float | None]) -> str:
    """최근 120개 밴드폭(오늘 포함) 대비 하위 20%면 수축, 상위 20%면 확장. 표본이 120 미만이면 보통."""
    usable = [item for item in bandwidths if item is not None]
    if len(usable) < BB_LOOKBACK:
        return "보통"
    window = usable[-BB_LOOKBACK:]
    current = window[-1]
    low = percentile_linear(window, 20)
    high = percentile_linear(window, 80)
    if low == high:
        return "보통"
    if current <= low:
        return "수축"
    if current >= high:
        return "확장"
    return "보통"


def rsi_zone(value: float) -> str:
    if value >= RSI_OVERBOUGHT:
        return "과매수"
    if value <= RSI_OVERSOLD:
        return "과매도"
    return "중립"


def stack_of(ma: dict[int, float | None]) -> str:
    present = [period for period in MA_PERIODS if ma.get(period) is not None]
    if len(present) < 2:
        return "혼조"
    vals = [ma[period] for period in present]
    if all(vals[i] > vals[i + 1] for i in range(len(vals) - 1)):
        return "정배열"
    if all(vals[i] < vals[i + 1] for i in range(len(vals) - 1)):
        return "역배열"
    return "혼조"


def close_side(close: float, ma: float | None, digits: int) -> str | None:
    if ma is None:
        return None
    left = dround(close, digits)
    right = dround(ma, digits)
    if left > right:
        return "위"
    if left < right:
        return "아래"
    return "같음"


def trend_of(stack: str, side20: str | None, sides: dict[str, str] | None = None) -> str:
    """추세. 정배열 + 종가가 20일선 위면 상승, 역배열 + 20일선 아래면 하락.
    이평 배열이 섞여(혼조) 있어도 종가가 비교할 이평선 전부(2개 이상)보다 위면 상승, 전부 아래면 하락으로 본다.
    (v19.2: 종가가 4개 이평선 모두 아래인데 '횡보'로 나오던 판정을 고쳤다.)"""
    if stack == "정배열" and side20 == "위":
        return "up"
    if stack == "역배열" and side20 == "아래":
        return "down"
    found = list((sides or {}).values())
    if len(found) >= 2:
        if all(side == "위" for side in found):
            return "up"
        if all(side == "아래" for side in found):
            return "down"
    return "sideways"


def direction_of(trend: str, rsi: float, hist: float, pct_b: float, scale: float) -> list[int]:
    trend_dir = 1 if trend == "up" else -1 if trend == "down" else 0
    rsi_dir = 1 if rsi > 50 else -1 if rsi < 50 else 0
    macd_dir = _sign(hist, scale)
    bb_dir = 1 if pct_b > 0.5 else -1 if pct_b < 0.5 else 0
    return [trend_dir, rsi_dir, macd_dir, bb_dir]


def alignment_of(directions: list[int]) -> str:
    nonzero = [item for item in directions if item != 0]
    if nonzero and all(item == nonzero[0] for item in nonzero):
        return "match"
    return "mixed"


def find_crosses(short: list[float | None], long: list[float | None], days: list[date], pair: str, window: int) -> list[dict]:
    events = []
    start = max(1, len(days) - window)
    for i in range(start, len(days)):
        s0, l0, s1, l1 = short[i - 1], long[i - 1], short[i], long[i]
        if None in (s0, l0, s1, l1):
            continue
        if s0 <= l0 and s1 > l1:
            kind = "golden"
        elif s0 >= l0 and s1 < l1:
            kind = "dead"
        else:
            continue
        events.append({"pair": pair, "kind": kind, "date": days[i].isoformat()})
    return events


def _swings(bars: list[Bar]) -> tuple[list[tuple[date, float]], list[tuple[date, float]]]:
    segment = bars[-SWING_WINDOW:]
    highs: list[tuple[date, float]] = []
    lows: list[tuple[date, float]] = []
    wing = SWING_WING
    for i in range(wing, len(segment) - wing):
        high = segment[i].high
        low = segment[i].low
        left_h = [segment[j].high for j in range(i - wing, i)]
        right_h = [segment[j].high for j in range(i + 1, i + wing + 1)]
        left_l = [segment[j].low for j in range(i - wing, i)]
        right_l = [segment[j].low for j in range(i + 1, i + wing + 1)]
        if high > max(left_h) and high > max(right_h):
            highs.append((segment[i].day, high))
        if low < min(left_l) and low < min(right_l):
            lows.append((segment[i].day, low))
    return highs, lows


def nearest_levels(bars: list[Bar], close: float) -> tuple[tuple[date, float] | None, tuple[date, float] | None]:
    highs, lows = _swings(bars)
    above = [(day, price) for day, price in highs if price > close]
    below = [(day, price) for day, price in lows if price < close]
    resistance = min(above, key=lambda item: (item[1], -item[0].toordinal())) if above else None
    support = max(below, key=lambda item: (item[1], item[0].toordinal())) if below else None
    return support, resistance


def _period_text(periods: list[int]) -> str:
    return "·".join(str(period) for period in periods) + "일선"


def _josa(word: str, pair: str) -> str:
    """받침이 있으면 pair 의 앞(은/으로), 없으면 뒤(는/로). 한글이 아니면 뒤."""
    left, right = pair.split("/")
    last = word[-1] if word else ""
    code = ord(last)
    batchim = 0xAC00 <= code <= 0xD7A3 and (code - 0xAC00) % 28 != 0
    return left if batchim else right


def _sign(value: float, scale: float) -> int:
    """가격 규모에 비해 먼지 수준인 값은 0으로 본다(선형 시계열의 MACD 부동소수 잔여)."""
    if abs(value) <= max(1e-9, abs(scale) * 1e-9):
        return 0
    return 1 if value > 0 else -1


def _where(sides: dict[str, str]) -> str:
    groups: dict[str, list[int]] = {"위": [], "아래": [], "같음": []}
    for period in MA_PERIODS:
        side = sides.get(str(period))
        if side in groups:
            groups[side].append(period)
    bits = []
    if groups["위"]:
        bits.append(f"{_period_text(groups['위'])}보다 위")
    if groups["아래"]:
        bits.append(f"{_period_text(groups['아래'])}보다 아래")
    if groups["같음"]:
        bits.append(f"{_period_text(groups['같음'])}과 같음")
    return ", ".join(bits) if bits else "비교할 이평이 없음"


def _trend_sentence(spec: dict, close_text: str, stack: str, trend: str, sides: dict[str, str]) -> str:
    del spec
    trend_word = {"up": "상승", "down": "하락", "sideways": "횡보"}[trend]
    if stack == "혼조":
        stack_word = "정배열도 역배열도 아닌 배열"
    else:
        stack_word = stack
    return (
        f"이평선은 {stack_word}이고, 종가 {close_text}{_josa(close_text, '은/는')} "
        f"{_where(sides)}라 {trend_word}{_josa(trend_word, '으로/로')} 봅니다."
    )


def _hist_bits(hist: float, prev: float | None, scale: float) -> str:
    sign = {1: "양수", -1: "음수", 0: "0"}[_sign(hist, scale)]
    base = 0.0 if prev is None else prev
    if _sign(hist - base, scale) == 0:
        change = "보합"
    elif hist > base:
        change = "증가"
    else:
        change = "감소"
    return f"MACD 히스토그램 {sign}·{change}"


def _cross_clause(crosses: list[dict]) -> str:
    bits = []
    for event in crosses:
        day = date.fromisoformat(event["date"])
        word = "골든크로스" if event["kind"] == "golden" else "데드크로스"
        bits.append(f"{day.month}월 {day.day}일 {event['pair']} {word}")
    return "최근 5거래일 안에 " + ", ".join(bits) + "가 있습니다."


def _macd_cross_clause(event: dict) -> str:
    day = date.fromisoformat(event["date"])
    way = "위로" if event["kind"] == "golden" else "아래로"
    return f"최근 3거래일 안에 {day.month}월 {day.day}일 MACD가 신호선을 {way} 돌파했습니다."


def interpretation(row: dict) -> str:
    first = _trend_sentence(TICKER_BY_ID[row["id"]], row["closeText"], row["stack"], row["trend"], row["closeVsMa"])
    agree = "신호가 일치합니다" if row["alignment"] == "match" else "신호가 엇갈립니다"
    second = (
        f"RSI {row['rsiText']}({row['rsiZone']}), {_hist_bits(row['macd']['histogram'], row['macd']['histogramPrev'], row['close'])}, "
        f"볼린저 %b {row['bollinger']['pctBText']}({row['bollinger']['state']})이라 {agree}."
    )
    extras = []
    if row["crosses"]:
        extras.append(_cross_clause(row["crosses"]))
    if row["macdCross"]:
        extras.append(_macd_cross_clause(row["macdCross"]))
    volume = row.get("volume")
    if volume and volume["state"] in {"급증", "감소"}:
        extras.append(f"거래량은 20일 평균의 {volume['ratioText']}입니다.")
    if extras:
        second = second + " " + " ".join(extras)
    return f"{first} {second}"


def watch_text(support: dict | None, resistance: dict | None) -> str:
    support_bit = f"지지 {support['priceText']}({support['basis']})" if support else "지지 없음"
    resistance_bit = f"저항 {resistance['priceText']}({resistance['basis']})" if resistance else "저항 없음"
    return f"내일 볼 가격은 {support_bit}, {resistance_bit}입니다."


def _recency(days: list[str], signal_day: str) -> int:
    if signal_day not in days:
        return 0
    ago = len(days) - 1 - days.index(signal_day)
    return max(0, RECENCY_BONUS_MAX - ago)


def collect_signals(row: dict, days: list[str]) -> list[dict]:
    signals = []
    for event in row["crosses"]:
        signals.append({
            "kind": "ma_cross",
            "date": event["date"],
            "score": SIGNAL_SCORES["ma_cross"] + _recency(days, event["date"]),
            "pair": event["pair"],
            "direction": event["kind"],
        })
    if row["macdCross"]:
        event = row["macdCross"]
        signals.append({
            "kind": "macd_cross",
            "date": event["date"],
            "score": SIGNAL_SCORES["macd_cross"] + _recency(days, event["date"]),
            "direction": event["kind"],
        })
    if row["rsiZone"] in {"과매수", "과매도"}:
        signals.append({
            "kind": "rsi_extreme",
            "date": row["asOf"],
            "score": SIGNAL_SCORES["rsi_extreme"] + _recency(days, row["asOf"]),
            "rsi": row["rsi"],
        })
    pct_b = row["bollinger"]["pctB"]
    if pct_b is not None and (pct_b > 1 or pct_b < 0):
        signals.append({
            "kind": "bb_break",
            "date": row["asOf"],
            "score": SIGNAL_SCORES["bb_break"] + _recency(days, row["asOf"]),
            "pctB": pct_b,
            "direction": "upper" if pct_b > 1 else "lower",
        })
    volume = row.get("volume")
    if volume and volume["state"] == "급증":
        signals.append({
            "kind": "volume_surge",
            "date": row["asOf"],
            "score": SIGNAL_SCORES["volume_surge"] + _recency(days, row["asOf"]),
            "ratio": volume["ratio"],
        })
    return signals


def basis_text(row: dict) -> str:
    """'(12/11 종가 기준)' — 신호가 난 날과 헷갈리지 않게, 계산에 쓴 마지막 종가의 날짜를 따로 적는다."""
    if not row.get("asOf"):
        return ""
    day = date.fromisoformat(row["asOf"])
    prefix = "미국 " if row["market"] == "US" else ""
    return f"({prefix}{day.month}/{day.day} 종가 기준)"


def headline(row: dict, signal: dict) -> str:
    day = date.fromisoformat(signal["date"])
    when = f"{day.month}월 {day.day}일"
    kind = signal["kind"]
    # 크로스는 며칠 전에 났을 수 있다. 난 날과 기준 종가일이 다르면 나눠 적는다("12월 7일 … 데드크로스(미국 12/11 종가 기준)").
    # 같은 날이면 종가일과 헷갈릴 일이 없어 기존 문구를 쓴다.
    split = kind in {"ma_cross", "macd_cross"} and signal["date"] != row.get("asOf")
    basis = basis_text(row) if split else ""
    if split:
        who = f"{row['name']} {when}"
    elif row["market"] == "US":
        who = f"{row['name']}(미국 {when} 종가)"
    else:
        who = f"{row['name']} {when}"
    if kind == "ma_cross":
        word = "골든크로스" if signal["direction"] == "golden" else "데드크로스"
        way = "위로" if signal["direction"] == "golden" else "아래로"
        return f"{who} {signal['pair']} {word}{basis}. 짧은 이평이 긴 이평을 {way} 지나갔습니다."
    if kind == "macd_cross":
        way = "위로" if signal["direction"] == "golden" else "아래로"
        return f"{who} MACD가 신호선을 {way} 돌파했습니다{basis}."
    if kind == "rsi_extreme":
        zone = "과매수" if signal["rsi"] >= RSI_OVERBOUGHT else "과매도"
        bound = "70 이상" if zone == "과매수" else "30 이하"
        return f"{who} RSI {fmt_rsi(signal['rsi'])}로 {zone}입니다. 14일 Wilder 기준 {bound}입니다."
    if kind == "bb_break":
        side = "상단" if signal["direction"] == "upper" else "하단"
        return f"{who} 종가가 볼린저 {side} 밖에 있습니다(%b {signal['pctB']:.2f})."
    ratio = signal["ratio"]
    return f"{who} 거래량이 20일 평균의 {ratio:.2f}배입니다."


def pick_strongest(rows: list[dict]) -> dict:
    best: tuple[tuple, dict, dict] | None = None
    for index, row in enumerate(rows):
        if not row.get("ok"):
            continue
        for signal in row.get("signals") or []:
            key = (signal["score"], signal["date"], -index)
            if best is None or key > best[0]:
                best = (key, row, signal)
    if best is None:
        if any(row.get("ok") for row in rows):
            text = "오늘은 크로스·RSI 극단·볼린저 이탈·거래량 급증 가운데 두드러진 신호가 없습니다."
        else:
            text = "계산된 종목이 없어 오늘의 신호를 고르지 못했습니다."
        return {"id": None, "name": None, "kind": None, "score": 0, "date": None, "text": text}
    _, row, signal = best
    return {
        "id": row["id"],
        "name": row["name"],
        "kind": signal["kind"],
        "score": signal["score"],
        "date": signal["date"],
        "text": headline(row, signal),
    }


def analyze_bars(spec: dict, bars: list[Bar]) -> dict:
    """확정 일봉(오래된 것 → 최신)으로 한 종목 지표를 계산한다. 봉이 MIN_BARS 미만이면 ValueError."""
    if len(bars) < MIN_BARS:
        raise ValueError(f"{spec['id']} bars {len(bars)} < {MIN_BARS}")
    closes = [bar.close for bar in bars]
    days = [bar.day for bar in bars]
    day_text = [day.isoformat() for day in days]
    ma_series = {period: sma_series(closes, period) for period in MA_PERIODS}
    ma = {period: ma_series[period][-1] for period in MA_PERIODS}
    rsi_values = rsi_series(closes, RSI_PERIOD)
    rsi = rsi_values[-1]
    if rsi is None:
        raise ValueError(f"{spec['id']} RSI 없음")
    line, signal, hist = macd_series(closes)
    if hist[-1] is None or line[-1] is None or signal[-1] is None:
        raise ValueError(f"{spec['id']} MACD 없음")
    bb_rows = [bollinger_at(closes, i) for i in range(len(closes))]
    bb = bb_rows[-1]
    if bb is None or bb["pctB"] is None:
        raise ValueError(f"{spec['id']} 볼린저 없음")
    digits = spec["digits"]
    kind = spec["kind"]
    sides = {str(period): close_side(closes[-1], ma[period], digits) for period in MA_PERIODS}
    sides = {key: value for key, value in sides.items() if value is not None}
    stack = stack_of(ma)
    trend = trend_of(stack, sides.get("20"), sides)
    alignment = alignment_of(direction_of(trend, rsi, hist[-1], bb["pctB"], closes[-1]))
    crosses: list[dict] = []
    for fast, slow in MA_CROSS_PAIRS:
        crosses.extend(find_crosses(ma_series[fast], ma_series[slow], days, f"{fast}/{slow}", MA_CROSS_WINDOW))
    macd_events = []
    start = max(1, len(days) - MACD_CROSS_WINDOW)
    for i in range(start, len(days)):
        prev_h, cur_h = hist[i - 1], hist[i]
        if prev_h is None or cur_h is None:
            continue
        if prev_h <= 0 < cur_h:
            macd_events.append({"kind": "golden", "date": days[i].isoformat()})
        elif prev_h >= 0 > cur_h:
            macd_events.append({"kind": "dead", "date": days[i].isoformat()})
    macd_cross = macd_events[-1] if macd_events else None
    volumes = [bar.volume for bar in bars]
    volume = _volume_block(volumes)
    support, resistance = nearest_levels(bars, closes[-1])
    support_row = _level(support, "60일 스윙 저점", kind, digits)
    resistance_row = _level(resistance, "60일 스윙 고점", kind, digits)
    macd_digits = 1 if kind == "krw" else 2
    pct_text = f"{bb['pctB']:.2f}"
    row = {
        "id": spec["id"],
        "name": spec["name"],
        "market": spec["market"],
        "kind": kind,
        "ok": True,
        "asOf": days[-1].isoformat(),
        "asOfText": f"{days[-1].year}.{days[-1].month:02d}.{days[-1].day:02d}",
        "bars": len(bars),
        "close": closes[-1],
        "closeText": fmt_price(closes[-1], kind, digits),
        "ma": {str(period): ma[period] for period in MA_PERIODS},
        "stack": stack,
        "closeVsMa": sides,
        "crosses": crosses,
        "rsi": rsi,
        "rsiText": fmt_rsi(rsi),
        "rsiZone": rsi_zone(rsi),
        "macd": {
            "line": line[-1],
            "signal": signal[-1],
            "histogram": hist[-1],
            "histogramPrev": hist[-2],
            "histogramText": fmt_signed(hist[-1], macd_digits),
        },
        "macdCross": macd_cross,
        "bollinger": {
            "mid": bb["mid"],
            "upper": bb["upper"],
            "lower": bb["lower"],
            "pctB": bb["pctB"],
            "pctBText": pct_text,
            "bandwidth": bb["bandwidth"],
            "state": band_state([item["bandwidth"] if item else None for item in bb_rows]),
        },
        "volume": volume,
        "support": support_row,
        "resistance": resistance_row,
        "trend": trend,
        "trendLabel": {"up": "상승", "down": "하락", "sideways": "횡보"}[trend],
        "alignment": alignment,
        "alignmentLabel": "일치" if alignment == "match" else "엇갈림",
    }
    row["signals"] = collect_signals(row, day_text)
    row["text"] = interpretation(row)
    row["watchText"] = watch_text(support_row, resistance_row)
    return row


def _level(item: tuple[date, float] | None, basis: str, kind: str, digits: int) -> dict | None:
    if item is None:
        return None
    day, price = item
    return {"price": price, "priceText": fmt_price(price, kind, digits), "basis": basis, "date": day.isoformat()}


def _volume_block(volumes: list[float | None]) -> dict | None:
    today = volumes[-1]
    prev = [item for item in volumes[-(VOLUME_AVG + 1) : -1] if item is not None and item > 0]
    if today is None or today <= 0 or len(prev) < VOLUME_AVG:
        return None
    avg = sum(prev) / len(prev)
    if avg <= 0:
        return None
    ratio = today / avg
    if ratio >= VOLUME_SURGE:
        state = "급증"
    elif ratio <= VOLUME_DRY:
        state = "감소"
    else:
        state = "보통"
    return {"today": today, "avg20": avg, "ratio": ratio, "ratioText": f"{ratio:.2f}배", "state": state}


def to_public(row: dict, source: str | None, adjusted: bool | None, krx_close: bool = False) -> dict:
    if not row.get("ok"):
        return {
            "id": row["id"],
            "name": row["name"],
            "market": row["market"],
            "kind": row.get("kind"),
            "ok": False,
            "source": None,
            "asOf": None,
            "message": MISSING,
        }
    public = {key: value for key, value in row.items() if key != "signals"}
    public["source"] = source
    public["adjusted"] = adjusted
    # 최근 봉의 종가를 KRX 정규장 종가로 실제로 바꿨으면 True. 화면 출처 라벨에 "최근 종가 KRX" 를 붙인다.
    public["krxClose"] = bool(krx_close)
    public["message"] = None
    return public


def missing_ticker(spec: dict) -> dict:
    return {
        "id": spec["id"],
        "name": spec["name"],
        "market": spec["market"],
        "kind": spec["kind"],
        "ok": False,
        "source": None,
        "asOf": None,
        "message": MISSING,
        "signals": [],
    }


def empty_report(target: date) -> dict:
    rows = [missing_ticker(spec) for spec in TICKERS]
    return {
        "asOf": target.isoformat(),
        "disclaimer": DISCLAIMER,
        "strongest": pick_strongest(rows),
        "tickers": [to_public(row, None, None) for row in rows],
    }


def build_for_brief(target: date, *, now: datetime | None = None, fetch=None) -> dict:
    """target 브리핑에 넣을 8종목 기술적 분석. fetch 는 테스트에서 네트워크 대신 넣는다."""
    now = now or datetime.now(KST)
    loader = fetch or fetch_bars
    analyzed: list[dict] = []
    chosen: list[tuple[str | None, bool | None, bool]] = []
    for spec in TICKERS:
        try:
            loaded = loader(spec, target, now)
        except Exception as exc:  # noqa: BLE001 - 한 종목 실패가 브리핑을 멈추면 안 된다
            log(f"{spec['name']} 수신 실패: {exc}")
            loaded = None
        if not loaded:
            analyzed.append(missing_ticker(spec))
            chosen.append((None, None, False))
            log(f"{spec['name']}: {MISSING}")
            continue
        bars, source, adjusted = loaded[0], loaded[1], loaded[2]
        krx_close = bool(loaded[3]) if len(loaded) > 3 else False
        try:
            row = analyze_bars(spec, bars)
        except Exception as exc:  # noqa: BLE001
            log(f"{spec['name']} 계산 실패: {exc}")
            analyzed.append(missing_ticker(spec))
            chosen.append((None, None, False))
            continue
        analyzed.append(row)
        chosen.append((source, adjusted, krx_close))
        log(f"{spec['name']}: {source} {row['bars']}봉 {row['asOf']} adjusted={adjusted}")
    return {
        "asOf": target.isoformat(),
        "disclaimer": DISCLAIMER,
        "strongest": pick_strongest(analyzed),
        "tickers": [to_public(row, source, adjusted, krx) for row, (source, adjusted, krx) in zip(analyzed, chosen)],
    }


def _with_timeout(fn, timeout: int = FETCH_TIMEOUT_SEC):
    pool = ThreadPoolExecutor(max_workers=1)
    try:
        return pool.submit(fn).result(timeout=timeout)
    finally:
        pool.shutdown(wait=False, cancel_futures=True)


def _silence(fn):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
        return fn()


_pykrx_mod = None


def _pykrx():
    global _pykrx_mod
    if _pykrx_mod is False:
        raise ImportError("pykrx 를 불러오지 못했습니다.")
    if _pykrx_mod is None:
        try:
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                from pykrx import stock as stock_mod
            _pykrx_mod = stock_mod
        except Exception:
            _pykrx_mod = False
            raise
    return _pykrx_mod


def _finite(value: object) -> float | None:
    try:
        number = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    if not math.isfinite(number):
        return None
    return number


def _frame_to_bars(frame, market: str) -> list[Bar]:
    import pandas as pd

    if frame is None or len(frame) == 0:
        return []
    bars: list[Bar] = []
    for idx, row in frame.iterrows():
        stamp = pd.Timestamp(idx)
        if stamp.tzinfo is not None:
            zone = "America/New_York" if market == "US" else "Asia/Seoul"
            stamp = stamp.tz_convert(zone)
        try:
            open_ = float(row["open"])
            high = float(row["high"])
            low = float(row["low"])
            close = float(row["close"])
        except (TypeError, ValueError, KeyError):
            continue
        volume = _finite(row.get("volume"))
        if not all(math.isfinite(x) for x in (open_, high, low, close)):
            continue
        bars.append(Bar(stamp.date(), open_, high, low, close, volume))
    return bars


def _rename_ohlcv(frame):
    import pandas as pd

    if frame is None:
        return frame
    mapping = {}
    for col in frame.columns:
        text = str(col).strip().lower()
        key = {"시가": "open", "고가": "high", "저가": "low", "종가": "close", "거래량": "volume"}.get(str(col).strip(), None)
        if key is None:
            key = {"open": "open", "high": "high", "low": "low", "close": "close", "volume": "volume"}.get(text)
        if key:
            mapping[col] = key
    out = frame.rename(columns=mapping)
    if isinstance(out.columns, pd.MultiIndex):
        out.columns = ["_".join(str(part) for part in col if part is not None) for col in out.columns]
    return out


def fetch_pykrx(spec: dict, start: date, end: date) -> tuple[list[Bar], bool]:
    """pykrx 일봉. 종목은 비수정(KRX)을 먼저 보고, 로그인 없이 비면 수정주가 경로를 쓴다. 지수는 KRX 지수."""

    def load():
        stock = _pykrx()
        s = start.strftime("%Y%m%d")
        e = end.strftime("%Y%m%d")
        if spec.get("index"):
            frame = stock.get_index_ohlcv_by_date(s, e, spec["pykrx"], name_display=False)
            return _frame_to_bars(_rename_ohlcv(frame), "KR"), False
        bars: list[Bar] = []
        try:
            frame = stock.get_market_ohlcv_by_date(s, e, spec["pykrx"], adjusted=False)
            bars = _frame_to_bars(_rename_ohlcv(frame), "KR")
        except Exception:  # noqa: BLE001 - 비수정 시세가 막히면 수정주가 경로를 본다
            bars = []
        if len(bars) >= MIN_BARS:
            return bars, False
        frame = stock.get_market_ohlcv_by_date(s, e, spec["pykrx"], adjusted=True)
        return _frame_to_bars(_rename_ohlcv(frame), "KR"), True

    bars, adjusted = _silence(lambda: _with_timeout(load))
    if len(bars) < MIN_BARS:
        raise RuntimeError(f"pykrx {len(bars)}봉")
    return bars, adjusted


def _yf_column(frame, name: str):
    import pandas as pd

    cols = frame.columns
    if isinstance(cols, pd.MultiIndex):
        for level in range(cols.nlevels):
            values = {str(item).lower() for item in cols.get_level_values(level)}
            if name.lower() in values:
                # match original case
                for item in cols.get_level_values(level):
                    if str(item).lower() == name.lower():
                        sub = frame.xs(item, axis=1, level=level)
                        if isinstance(sub, pd.DataFrame):
                            return sub.iloc[:, 0]
                        return sub
    for col in cols:
        if str(col).lower() == name.lower():
            series = frame[col]
            if isinstance(series, pd.DataFrame):
                return series.iloc[:, 0]
            return series
    raise KeyError(name)


def fetch_yfinance(spec: dict, start: date, end: date) -> list[Bar]:
    def load():
        import pandas as pd
        import yfinance as yf

        frame = yf.download(
            spec["yf"],
            start=start.isoformat(),
            end=(end + timedelta(days=1)).isoformat(),
            auto_adjust=False,
            progress=False,
            threads=False,
        )
        if frame is None or len(frame) == 0:
            raise RuntimeError("yfinance 비어 있음")
        close = _yf_column(frame, "Close")
        try:
            volume = _yf_column(frame, "Volume")
        except KeyError:
            volume = pd.Series([float("nan")] * len(close), index=close.index)
        data = pd.DataFrame({
            "open": _yf_column(frame, "Open"),
            "high": _yf_column(frame, "High"),
            "low": _yf_column(frame, "Low"),
            "close": close,
            "volume": volume,
        })
        return _frame_to_bars(data, spec["market"])

    return _silence(lambda: _with_timeout(load))


def fetch_naver(spec: dict, start: date, end: date) -> list[Bar]:
    code = spec.get("naver")
    if not code:
        raise RuntimeError("네이버 코드 없음")
    url = (naver_prices.INDEX_CHART_URL if spec.get("index") else naver_prices.CHART_URL).format(code=code)

    def load():
        import requests

        response = requests.get(
            url,
            params={"startDateTime": start.strftime("%Y%m%d"), "endDateTime": end.strftime("%Y%m%d")},
            headers=naver_prices.HEADERS,
            timeout=20,
        )
        response.raise_for_status()
        rows = response.json()
        if not isinstance(rows, list):
            raise RuntimeError("네이버 일봉 형식 오류")
        bars: list[Bar] = []
        for row in rows:
            try:
                day = datetime.strptime(str(row["localDate"]), "%Y%m%d").date()
                close = float(row["closePrice"])
                high = float(row["highPrice"])
                low = float(row["lowPrice"])
                open_ = float(row.get("openPrice") or close)
                raw_volume = row.get("accumulatedTradingVolume")
                volume = None if raw_volume in (None, "") else float(raw_volume)
            except (KeyError, TypeError, ValueError):
                continue
            bars.append(Bar(day, open_, high, low, close, volume))
        return bars

    return _with_timeout(load, timeout=25)


def fetch_bars(spec: dict, target: date, now: datetime) -> tuple[list[Bar], str, bool] | None:
    start = target - timedelta(days=LOOKBACK_CALENDAR_DAYS)
    end = target
    expected = expected_last_session(spec["market"], target, now)
    candidates: list[tuple[str, list[Bar], bool]] = []
    for source in source_order(spec):
        try:
            if source == "pykrx":
                raw, adjusted = fetch_pykrx(spec, start, end)
            elif source == "yfinance":
                raw, adjusted = fetch_yfinance(spec, start, end), False
            else:
                raw, adjusted = fetch_naver(spec, start, end), False
            bars = clip_bars(raw, spec["market"], target, now)
            log(f"{spec['name']} {source} 수신 {len(bars)}봉")
            if len(bars) >= MIN_BARS:
                candidates.append((source, bars, adjusted))
            # 200봉이 넘고 마지막 봉이 기대한 최신 거래일이면 더 받지 않는다. 덜 갱신된 소스면 다음 소스도 받아 더 최신인 쪽을 고른다.
            if len(bars) >= FULL_BARS and bars[-1].day >= expected:
                break
        except Exception as exc:  # noqa: BLE001
            log(f"{spec['name']} {source} 실패: {type(exc).__name__}: {exc}")
    picked = select_bars(candidates)
    if picked is None:
        return None
    source, bars, adjusted = picked
    if bars[-1].day < expected:
        log(f"{spec['name']} 마지막 봉 {bars[-1].day} 가 기대한 {expected} 보다 앞섭니다({source})")
    bars, krx_changed = apply_krx_closes(spec, bars, target)
    return bars, source, adjusted, krx_changed > 0


def apply_krx_closes(spec: dict, bars: list[Bar], target: date, closes: dict[date, float] | None = None) -> tuple[list[Bar], int]:
    """한국 종목(지수 제외)의 일봉 종가를 브리프 본문과 같은 KRX 정규장 종가(15:30 분봉)로 맞춘다.
    일봉(통합 시세) 종가는 15:30 이후 시간외·NXT 체결이 섞여 시각마다 바뀌어, 같은 날 홈 타일과 달라졌다(v18 라이브 QA).
    기준일과 직전 봉이 모두 분봉 보관 범위에 있을 때만 바꾸고, 못 받으면 그대로 둔다. 바뀐 봉은 고가·저가 범위를 넘으면 넓힌다."""
    if spec["market"] != "KR" or spec.get("index") or not spec.get("naver"):
        return bars, 0
    try:
        found = closes if closes is not None else naver_prices.fetch_krx_closes(spec["naver"], target)
    except Exception as exc:  # noqa: BLE001 - 분봉을 못 받으면 받은 일봉을 그대로 쓴다
        log(f"{spec['name']} KRX 정규장 종가(분봉)를 받지 못해 일봉 종가를 씁니다: {type(exc).__name__}: {exc}")
        return bars, 0
    if not naver_prices.krx_applicable([(bar.day, bar.close) for bar in bars], found, target):
        return bars, 0
    out: list[Bar] = []
    changed = 0
    for bar in bars:
        krx = found.get(bar.day)
        if krx is not None and 0.5 < abs(krx - bar.close) <= bar.close * naver_prices.KRX_MAX_GAP:
            out.append(replace(bar, close=krx, high=max(bar.high, krx), low=min(bar.low, krx)))
            changed += 1
        else:
            out.append(bar)
    if changed:
        log(f"{spec['name']} 최근 {changed}개 봉의 종가를 KRX 정규장 종가로 맞춤")
    return out, changed
