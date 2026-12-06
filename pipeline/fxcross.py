"""삼각 환율(원/달러 · 달러/엔 · 원/100엔) 패널 계산.

· 원/달러, 원/100엔: 네이버 금융 하나은행 고시(FX_USDKRW, FX_JPYKRW). 일별 목록 + 현재 고시를 attach_fx_live 로 합친다(영업일 기준).
· 달러/엔: 네이버 금융 exchangeWorld/USDJPY(레피니티브 일별 종가). 날짜만 있는 행이라 한국 날짜가 바뀐 뒤(다음 날)부터 확정으로 본다.
· 원/엔 '몇 년 만의 최저'는 저장소에 넣어 둔 2004-04-12 이후 하나은행 일별 고시(pipeline/data/fx_jpykrw_hana.json)와
  최근 목록을 합쳐 계산한다. 자료 시작 이전은 모르므로 '역대 최저'라고 쓰지 않는다.
"""
from __future__ import annotations

import json
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import naver_prices

KST = ZoneInfo("Asia/Seoul")
SEED_FILE = Path(__file__).resolve().parent / "data" / "fx_jpykrw_hana.json"
_seed_cache: list[tuple[date, float]] | None = None


def load_seed(path: Path = SEED_FILE) -> list[tuple[date, float]]:
    global _seed_cache
    if _seed_cache is not None and path == SEED_FILE:
        return _seed_cache
    try:
        body = json.loads(path.read_text(encoding="utf-8"))
        rows = sorted((date.fromisoformat(d), float(v)) for d, v in body.get("rows", []))
    except Exception:  # noqa: BLE001
        rows = []
    if path == SEED_FILE:
        _seed_cache = rows
    return rows


def r2(v: float | None, n: int = 2) -> float | None:
    return None if v is None else round(v, n)


def pct(a: float, b: float) -> float | None:
    return None if not b else (a / b - 1) * 100


def low_since(history: list[tuple[date, float]], day: date, value: float, min_years: float = 1.0) -> dict | None:
    """day 의 value 가 '언제 이후 최저'인지. day 이전에 value 이하였던 가장 최근 날짜를 찾는다.
    · 그런 날짜가 있고 min_years 이상 떨어져 있으면 {since, sinceClose, years}.
    · 자료 안에 더 낮은 날이 없으면 {lowestInData: True, dataFrom} — '자료 시작 이후 최저'(역대가 아님).
    · 1년 안에 더 낮은 날이 있으면 None(굳이 표시하지 않음)."""
    prior = [(d, v) for d, v in history if d < day]
    if not prior:
        return None
    lower = [(d, v) for d, v in prior if v <= value + 1e-9]
    if not lower:
        return {"lowestInData": True, "dataFrom": prior[0][0].isoformat(), "years": r2((day - prior[0][0]).days / 365.25, 1)}
    since, close = lower[-1]
    years = (day - since).days / 365.25
    if years < min_years:
        return None
    return {"lowestInData": False, "since": since.isoformat(), "sinceClose": close, "years": r2(years, 1), "dataFrom": prior[0][0].isoformat()}


def merge_history(seed: list[tuple[date, float]], recent: list[tuple[date, float]]) -> list[tuple[date, float]]:
    merged = {d: v for d, v in seed}
    merged.update({d: v for d, v in recent})
    return sorted(merged.items())


def hana_leg(rows: list[dict], live: dict | None, now: datetime) -> tuple[dict | None, list[tuple[date, float]]]:
    """하나은행 고시 하나(원/달러 또는 원/100엔). 반환: (표시 값, 합친 일별 [(영업일, 값)])."""
    bars = [(r["date"], r["close"]) for r in rows if r["date"] <= now.date()]
    if len(bars) < 2:
        return None, bars
    info = None
    if live:
        bars, info = naver_prices.attach_fx_live(bars, live)
        if info and info["date"] > now.date():
            info = None
    last_day, value = bars[-1]
    if info:
        prev, change, ratio = info["prevClose"], info["change"], info.get("ratio")
        d1 = ratio if ratio is not None else pct(value, prev)
        final = False  # 현재 고시가 붙은 마지막 행은 다음 영업일 행이 생기기 전까지 잠정
        ts = info.get("ts")
    else:
        prev = bars[-2][1]
        change, d1 = value - prev, pct(value, prev)
        final = last_day < now.date()
        ts = None
    d5 = pct(value, bars[-6][1]) if len(bars) >= 6 else None
    return {
        "asOf": last_day.isoformat(),
        "value": value,
        "prev": r2(prev, 4),
        "change": r2(change, 4),
        "d1": r2(d1),
        "d5": r2(d5),
        "final": final,
        "round": info.get("round") if info else None,
        "noticeAt": ts.strftime("%H:%M") if ts else None,
        "noticeIso": ts.isoformat() if ts else None,
    }, bars


def world_leg(rows: list[dict], now: datetime) -> dict | None:
    """달러/엔(레피니티브 일별 종가). 날짜만 있는 행은 한국 날짜가 바뀐 뒤에만 확정으로 쓴다."""
    # 네이버 행의 localTradedAt 은 '2026-12-02T00:00:00+09:00' 처럼 한국 날짜 자정이다. parse_market_rows 는 이를 미국 동부 날짜(12/1)로
    # 바꾸므로 여기서는 한국 날짜로 되돌린다(하나은행 같은 날 고시로 계산한 재정 환율과 날짜가 맞는 쪽이 한국 날짜).
    def kst_day(r: dict) -> date:
        ts = r.get("ts")
        return ts.astimezone(KST).date() if ts is not None and ts.tzinfo else r["date"]
    rows = sorted(({**r, "date": kst_day(r)} for r in rows), key=lambda r: r["date"])
    done = [r for r in rows if r["date"] < now.date()]
    if len(done) < 2:
        return None
    last, prev = done[-1], done[-2]
    return {
        "asOf": last["date"].isoformat(),
        "value": last["close"],
        "prev": prev["close"],
        "change": r2(last["close"] - prev["close"], 4),
        "d1": r2(pct(last["close"], prev["close"])),
        "d5": r2(pct(last["close"], done[-6]["close"])) if len(done) >= 6 else None,
        "open": last.get("open"),
        "high": last.get("high"),
        "low": last.get("low"),
        "final": True,
    }


def fx_cross(naver: dict, live: dict, now: datetime, seed: list[tuple[date, float]] | None = None) -> dict:
    seed = load_seed() if seed is None else seed
    krw, _ = hana_leg(naver.get("krw") or [], live.get("krw"), now)
    jpy, jpy_bars = hana_leg(naver.get("jpykrw") or [], live.get("jpykrw"), now)
    usdjpy = world_leg(naver.get("usdjpy") or [], now)
    out: dict = {
        "available": bool(krw or jpy or usdjpy),
        "usdkrw": krw,
        "jpykrw": jpy,
        "usdjpy": usdjpy,
        "sources": {
            "usdkrw": "네이버 금융 · 하나은행 고시(원/달러)",
            "jpykrw": "네이버 금융 · 하나은행 고시(원/100엔, 직접 고시값)",
            "usdjpy": "네이버 금융 · 레피니티브 일별 종가(달러/엔)",
        },
        "missing": [k for k, v in (("usdkrw", krw), ("jpykrw", jpy), ("usdjpy", usdjpy)) if not v],
    }
    if jpy:
        history = merge_history(seed, [(d, v) for d, v in jpy_bars if d < date.fromisoformat(jpy["asOf"])])
        out["jpykrw"]["low"] = low_since(history, date.fromisoformat(jpy["asOf"]), jpy["value"])
        out["jpykrw"]["historyFrom"] = history[0][0].isoformat() if history else None
        out["jpykrw"]["historyDays"] = len(history)
        # 마지막 값이 고시 진행 중(잠정)이면, 직전 확정 영업일 값의 '이후 최저'도 따로 둔다.
        out["jpykrw"]["finalLow"] = None
        if not jpy["final"] and len(jpy_bars) >= 2:
            fd, fv = jpy_bars[-2]
            prior = merge_history(seed, [(d, v) for d, v in jpy_bars if d < fd])
            out["jpykrw"]["finalLow"] = {"asOf": fd.isoformat(), "value": fv, "low": low_since(prior, fd, fv)}
        # 최근 10영업일(현재 제외) 중 가장 낮은 종가의 '이후 최저' — 현재 값이 저점이 아닐 때(저점 직후 반등) 기준일을 다시 잡아 보여 준다.
        out["jpykrw"]["recentLow"] = None
        window = [(d, v) for d, v in jpy_bars if d < date.fromisoformat(jpy["asOf"])][-10:]
        if window:
            rd, rv = min(window, key=lambda x: (x[1], x[0]))
            rlow = low_since(merge_history(seed, [(d, v) for d, v in jpy_bars if d < rd]), rd, rv)
            if rlow:
                out["jpykrw"]["recentLow"] = {"asOf": rd.isoformat(), "value": rv, "low": rlow}
    # 같은 고시 회차끼리의 재정 달러/엔(원/달러 ÷ 원/1엔). 두 고시의 영업일과 고시 회차 번호(degreeCount)가 같을 때만 계산한다.
    if krw and jpy and krw["asOf"] == jpy["asOf"] and krw.get("round") is not None and krw.get("round") == jpy.get("round"):
        implied = krw["value"] / (jpy["value"] / 100)
        out["implied"] = {
            "usdjpy": r2(implied, 2),
            "asOf": krw["asOf"],
            "noticeAt": krw.get("noticeAt"),
            "label": "하나은행 같은 회차 고시로 계산(원/달러 ÷ 원/100엔 × 100)",
            "gapVsMarket": r2(implied - usdjpy["value"], 2) if usdjpy and usdjpy["asOf"] == krw["asOf"] else None,
        }
    else:
        out["implied"] = None
    return out
