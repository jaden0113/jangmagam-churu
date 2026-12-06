"""한국·미국 증시 휴장일 조회. 데이터는 market_holidays.json (make_holidays.py 가 만듦)."""

from __future__ import annotations

import json
from datetime import date, timedelta
from functools import lru_cache
from pathlib import Path

_FILE = Path(__file__).parent / "market_holidays.json"


@lru_cache(maxsize=1)
def _data() -> dict:
    try:
        return json.loads(_FILE.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001 - 파일이 없으면 주말만 휴장으로 본다
        return {"kr": {}, "us": {}, "usEarlyClose": {}, "range": [0, 0]}


def covered(d: date) -> bool:
    lo, hi = _data().get("range", [0, 0])
    return lo <= d.year <= hi


def kr_holiday(d: date) -> str | None:
    """휴장 사유(주말 포함). 거래일이면 None."""
    if d.weekday() >= 5:
        return "주말"
    return _data()["kr"].get(d.isoformat())


def us_holiday(d: date) -> str | None:
    if d.weekday() >= 5:
        return "주말"
    return _data()["us"].get(d.isoformat())


def us_early_close(d: date) -> str | None:
    return _data()["usEarlyClose"].get(d.isoformat())


def is_kr_trading_day(d: date) -> bool:
    return kr_holiday(d) is None


def is_us_trading_day(d: date) -> bool:
    return us_holiday(d) is None


def next_kr_trading_day(d: date) -> date:
    """d '다음' 한국 거래일(d 자신은 제외)."""
    nxt = d + timedelta(days=1)
    for _ in range(20):
        if is_kr_trading_day(nxt):
            return nxt
        nxt += timedelta(days=1)
    return nxt
