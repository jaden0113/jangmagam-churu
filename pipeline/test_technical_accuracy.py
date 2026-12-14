"""2026-12-10, 2026-12-11 일봉으로 앱 지표와 독립 구현(pandas)을 비교한다.

독립 구현은 technical.py 를 호출하지 않고 같은 봉에 SMA, Wilder RSI,
SMA 시드 EMA 의 MACD, 모집단 표준편차 볼린저를 다시 계산한다.
봉은 pipeline/fixtures/ta_ohlc_20261211.json (공개 시세)이다.
"""

from __future__ import annotations

import json
import unittest
from datetime import date
from pathlib import Path

import pandas as pd

import technical as ta

FIXTURE = Path(__file__).parent / "fixtures" / "ta_ohlc_20261211.json"
DATES = (date(2026, 12, 10), date(2026, 12, 11))
REQUIRED = ("KS11", "005930")
MA_BB_TOL = 0.0005  # ±0.05%
RSI_TOL = 0.5
MACD_TOL = 0.01  # ±1%


def _bars(rows: list[dict], end: date) -> list[ta.Bar]:
    out = []
    for row in rows:
        day = date.fromisoformat(row["date"])
        if day > end:
            continue
        volume = row.get("volume")
        out.append(ta.Bar(day, float(row["open"]), float(row["high"]), float(row["low"]), float(row["close"]), None if volume is None else float(volume)))
    return out


def _independent(closes: list[float]) -> dict:
    """technical.py 와 다른 파일에서 처음부터 쓴 계산. pandas 는 배열 도구로만 쓴다."""
    series = pd.Series(closes, dtype="float64")

    def sma(period: int):
        if len(series) < period:
            return None
        return float(series.rolling(period).mean().iloc[-1])

    def ema(values: pd.Series, period: int) -> pd.Series:
        out = pd.Series(index=values.index, dtype="float64")
        if len(values) < period:
            return out
        k = 2 / (period + 1)
        prev = float(values.iloc[:period].mean())
        out.iloc[period - 1] = prev
        for i in range(period, len(values)):
            prev = float(values.iloc[i]) * k + prev * (1 - k)
            out.iloc[i] = prev
        return out

    delta = series.diff()
    gain = delta.clip(lower=0)
    loss = (-delta).clip(lower=0)
    period = 14
    avg_gain = float(gain.iloc[1 : period + 1].mean())
    avg_loss = float(loss.iloc[1 : period + 1].mean())
    for i in range(period + 1, len(series)):
        avg_gain = (avg_gain * (period - 1) + float(gain.iloc[i])) / period
        avg_loss = (avg_loss * (period - 1) + float(loss.iloc[i])) / period
    if avg_loss == 0:
        rsi = 50.0 if avg_gain == 0 else 100.0
    else:
        rsi = 100 - 100 / (1 + avg_gain / avg_loss)

    ema_fast = ema(series, 12)
    ema_slow = ema(series, 26)
    macd_line = ema_fast - ema_slow
    valid = macd_line.dropna()
    signal_seed = float(valid.iloc[:9].mean())
    prev = signal_seed
    signal = prev
    k = 2 / 10
    for i in range(9, len(valid)):
        prev = float(valid.iloc[i]) * k + prev * (1 - k)
        signal = prev
    macd = float(valid.iloc[-1])
    hist = macd - signal

    window = series.iloc[-20:]
    mid = float(window.mean())
    sd = float(window.std(ddof=0))
    upper = mid + 2 * sd
    lower = mid - 2 * sd
    return {
        "ma20": sma(20),
        "ma60": sma(60),
        "ma120": sma(120),
        "ma200": sma(200),
        "rsi": rsi,
        "macd": macd,
        "signal": signal,
        "hist": hist,
        "mid": mid,
        "upper": upper,
        "lower": lower,
    }


def _close(actual: float, expected: float, tol: float, label: str):
    if expected is None or actual is None:
        raise AssertionError(f"{label} missing actual={actual} expected={expected}")
    base = abs(expected)
    if base < 1e-6:
        if abs(actual - expected) > 1e-4:
            raise AssertionError(f"{label} {actual} != {expected}")
        return
    gap = abs(actual - expected) / base
    if gap > tol:
        raise AssertionError(f"{label} {actual} vs {expected} rel {gap:.6%} > {tol:.4%}")


class AccuracyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not FIXTURE.exists():
            raise unittest.SkipTest(f"정확도 봉 파일이 없습니다: {FIXTURE}")
        cls.payload = json.loads(FIXTURE.read_text(encoding="utf-8"))

    def test_fixed_dates_match_independent_pandas(self):
        series = self.payload["series"]
        for ticker_id in REQUIRED:
            self.assertIn(ticker_id, series, ticker_id)
        for ticker_id, block in series.items():
            spec = ta.TICKER_BY_ID[ticker_id]
            for day in DATES:
                bars = _bars(block["bars"], day)
                if not bars or bars[-1].day != day:
                    if ticker_id in REQUIRED:
                        self.fail(f"{ticker_id} 에 {day.isoformat()} 봉이 없습니다")
                    continue
                app = ta.analyze_bars(spec, bars)
                other = _independent([bar.close for bar in bars])
                label = f"{ticker_id} {day.isoformat()}"
                for period in (20, 60, 120, 200):
                    _close(app["ma"][str(period)], other[f"ma{period}"], MA_BB_TOL, f"{label} MA{period}")
                _close(app["bollinger"]["mid"], other["mid"], MA_BB_TOL, f"{label} BB mid")
                _close(app["bollinger"]["upper"], other["upper"], MA_BB_TOL, f"{label} BB upper")
                _close(app["bollinger"]["lower"], other["lower"], MA_BB_TOL, f"{label} BB lower")
                self.assertLessEqual(abs(app["rsi"] - other["rsi"]), RSI_TOL, label)
                _close(app["macd"]["line"], other["macd"], MACD_TOL, f"{label} MACD")
                _close(app["macd"]["signal"], other["signal"], MACD_TOL, f"{label} signal")
                _close(app["macd"]["histogram"], other["hist"], MACD_TOL, f"{label} hist")


if __name__ == "__main__":
    unittest.main()
