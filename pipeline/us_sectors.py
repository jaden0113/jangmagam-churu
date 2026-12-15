"""미국장 '주도섹터' 탭 자료(us-sectors/YYYY-MM-DD.json).

미국 정규장이 끝난 뒤 하루 한 번, 유니버스(pipeline/us_universe.json: S&P 500 ∪ 나스닥 100 ∪ 주요·레버리지 ETF)의
일봉을 yfinance 로 받아 직접 계산한다. 야후 스크리너(most active, day gainers)는 순위 계산에 쓰지 않는다.

    · 거래대금 = 그날 종가 × 거래량(달러). 상위 20.
    · 등락률 = 그날 종가 ÷ 직전 거래일 종가 − 1. 거래대금 MIN_GAINER_VALUE_USD 이상인 종목만, 상위 20.
    · 섹터 등락 = 섹터 ETF 19개(us_sector_map.json 의 sectorEtfs)의 같은 등락률.
섹터·한글 이름은 us_sector_map.json 으로 정한다. 섹터 매핑이 없으면 "기타", 한글 이름이 없으면 영문 이름을 그대로 쓴다.
원/달러는 v17 홈과 같은 값(가장 최근 브리핑 data.json 의 KRW, 하나은행 고시)을 쓰고, 없으면 하나은행 현재 고시를 받는다.

야후가 마감 직후 일봉의 Close 를 비워 두는 날이 있다(거래량은 있고 종가만 NaN). 그때는 그 세션 정규장 마지막 장중 봉(5분, 없으면 1시간)의
종가로 채우고 그 종목에 closeSource="intraday" 를 남긴다. 등락률의 직전 종가는 항상 일봉의 진짜 종가를 쓴다. 장중 봉도 없으면 그 종목은 뺀다.

종료 코드: 0 저장, 2 미국 휴장일(쓰지 않음), 1 실패(받은 종목이 너무 적으면 쓰지 않음).
장중 스냅샷은 이번 범위가 아니지만 같은 형식(kind="intraday")으로 넣을 수 있게 kind 를 남긴다.
"""

from __future__ import annotations

import argparse
import contextlib
import io
import json
import os
import uuid
import sys
import traceback
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import market_calendar

HERE = Path(__file__).parent
UNIVERSE_FILE = HERE / "us_universe.json"
MAP_FILE = HERE / "us_sector_map.json"
KST = ZoneInfo("Asia/Seoul")
NY = ZoneInfo("America/New_York")

VERSION = 1
TOP_N = 20
MIN_GAINER_VALUE_USD = 50_000_000
US_CLOSE = time(16, 0)
US_EARLY_CLOSE = time(13, 0)
# 정규장 종료 뒤 일봉이 확정될 때까지 기다리는 여유
SETTLE_MINUTES = 30
# 유니버스의 이 비율보다 적게 받으면 실패로 보고 파일을 쓰지 않는다(전날 화면을 그대로 둔다)
MIN_COVERAGE = 0.5
FALLBACK_SECTOR = "기타"
# 야후가 한꺼번에 많이 받으면 429 를 주므로 동시 요청 수를 줄이고, 빠진 티커만 잠깐 쉬었다 다시 받는다
FETCH_THREADS = 8
FETCH_RETRIES = 2
FETCH_RETRY_SLEEP_SEC = 8
# 일봉 Close 가 비어 있을 때 종가를 채울 장중 봉(먼저 5분, 없는 종목만 1시간)
INTRADAY_INTERVALS = ("5m", "1h")
REGULAR_OPEN = time(9, 30)


def log(message: str) -> None:
    print(f"[us_sectors] {message}", file=sys.stderr, flush=True)


def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


# ── 분류 ────────────────────────────────────────────────────────────────
def classify(entry: dict, mapping: dict) -> dict:
    """티커 한 개의 한글 이름·섹터. mapped=False 면 섹터 매핑이 없어 '기타'로 둔 것."""
    symbol = entry["symbol"]
    own = (mapping.get("tickers") or {}).get(symbol) or {}
    sector = own.get("sector") or (mapping.get("industry") or {}).get(entry.get("industry") or "") or (mapping.get("sector") or {}).get(entry.get("sector") or "")
    english = (entry.get("name") or symbol).strip() or symbol
    return {
        "symbol": symbol,
        "name": own.get("ko") or english,
        "nameEn": english,
        "hasKo": bool(own.get("ko")),
        "sector": sector or mapping.get("fallbackSector") or FALLBACK_SECTOR,
        "mapped": bool(sector),
    }


# ── 세션 ────────────────────────────────────────────────────────────────
def session_close_utc(day: date) -> datetime:
    close = US_EARLY_CLOSE if market_calendar.us_early_close(day) else US_CLOSE
    return datetime.combine(day, close, NY).astimezone(timezone.utc)


def latest_closed_session(now: datetime) -> date:
    """now(UTC 인식 시각) 기준으로 정규장이 끝나 일봉이 확정된 가장 최근 미국 거래일."""
    day = now.astimezone(NY).date()
    for _ in range(15):
        if market_calendar.is_us_trading_day(day) and session_close_utc(day) + timedelta(minutes=SETTLE_MINUTES) <= now:
            return day
        day -= timedelta(days=1)
    raise RuntimeError("최근 15일 안에 끝난 미국 거래일을 찾지 못했습니다.")


# ── 시세 ────────────────────────────────────────────────────────────────
def download(symbols: list[str], session: date):
    import yfinance as yf

    sink = io.StringIO()
    with contextlib.redirect_stderr(sink), contextlib.redirect_stdout(sink):
        frame = yf.download(
            symbols,
            start=(session - timedelta(days=12)).isoformat(),
            end=(session + timedelta(days=1)).isoformat(),
            interval="1d",
            auto_adjust=False,
            actions=False,
            progress=False,
            threads=FETCH_THREADS,
            group_by="ticker",
        )
    noise = sink.getvalue().strip()
    if noise:
        log(noise.replace("\n", " / ")[:600])
    return frame


Bar = tuple  # (날짜, 종가 또는 None, 거래량)


class Bars(dict):
    """{티커: [(날짜, 종가, 거래량)]}. intraday = 일봉 종가가 비어 장중 봉으로 채운 티커."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.intraday: set[str] = set()


def bars_from_frame(frame, symbols: list[str]) -> dict[str, list[tuple]]:
    """{티커: [(날짜, 종가, 거래량)]}. 종가는 배당 미조정(야후 화면의 종가·등락률과 같은 기준).
    종가가 비었어도 거래량이 있는 봉은 종가 None 으로 남긴다(장중 봉으로 채우기 위해). 거래량도 없으면 버린다."""
    import pandas as pd

    out: dict[str, list[tuple[date, float, float]]] = {}
    if frame is None or getattr(frame, "empty", True):
        return out
    multi = isinstance(frame.columns, pd.MultiIndex)
    for symbol in symbols:
        try:
            sub = frame[symbol] if multi else frame
            closes, volumes = sub["Close"], sub["Volume"]
        except Exception:  # noqa: BLE001 - 받지 못한 티커는 뺀다
            continue
        bars = []
        for idx, close in closes.items():
            vol = volumes.get(idx)
            volume = 0.0 if vol is None or pd.isna(vol) else float(vol)
            if close is None or pd.isna(close) or float(close) <= 0:
                if volume > 0:
                    bars.append((pd.Timestamp(idx).date(), None, volume))
                continue
            bars.append((pd.Timestamp(idx).date(), float(close), volume))
        if bars:
            out[symbol] = sorted(bars)
    return out


def download_intraday(symbols: list[str], session: date, interval: str):
    """그 세션 전후 이틀의 장중 봉(5분 또는 1시간). 정규장만(prepost=False)."""
    import yfinance as yf

    sink = io.StringIO()
    with contextlib.redirect_stderr(sink), contextlib.redirect_stdout(sink):
        frame = yf.download(
            symbols,
            start=(session - timedelta(days=1)).isoformat(),
            end=(session + timedelta(days=2)).isoformat(),
            interval=interval,
            auto_adjust=False,
            actions=False,
            progress=False,
            prepost=False,
            threads=FETCH_THREADS,
            group_by="ticker",
        )
    noise = sink.getvalue().strip()
    if noise:
        log(f"장중 {interval}: " + noise.replace("\n", " / ")[:400])
    return frame


def session_close_time(session: date) -> time:
    return US_EARLY_CLOSE if market_calendar.us_early_close(session) else US_CLOSE


def fresh_from(session: date, interval: str) -> time:
    """장중 마지막 봉이 '마감 직전'이라고 볼 수 있는 가장 이른 봉 시작 시각(뉴욕).
    5분 봉: 마감 10분 전(보통 15:50, 조기 폐장 12:50) 이후에 시작한 봉. 1시간 봉: 마지막 1시간 봉(보통 15:30, 조기 폐장 12:30).
    이보다 앞선 봉에서 끝났으면 그 뒤로 거래가 끊긴(오래 멈춘) 종목이라 그 가격을 종가로 쓰지 않는다."""
    close = session_close_time(session)
    back = timedelta(hours=1) if interval == "1h" else timedelta(minutes=10)
    return (datetime.combine(session, close) - back).time()


def intraday_last_bars_from_frame(frame, symbols: list[str], session: date) -> dict[str, tuple[float, time]]:
    """{티커: (그 세션 정규장 마지막 장중 봉의 종가, 그 봉의 시작 시각(뉴욕))}. 정규장(09:30 이상, 폐장 시각 미만) 봉만 본다."""
    import pandas as pd

    out: dict[str, tuple[float, time]] = {}
    if frame is None or getattr(frame, "empty", True):
        return out
    close_at = session_close_time(session)
    multi = isinstance(frame.columns, pd.MultiIndex)
    for symbol in symbols:
        try:
            closes = (frame[symbol] if multi else frame)["Close"]
        except Exception:  # noqa: BLE001
            continue
        series = closes.dropna().sort_index()
        if series.empty:
            continue
        index = series.index
        local = index.tz_localize(NY) if index.tz is None else index.tz_convert(NY)
        keep = [i for i, ts in enumerate(local) if ts.date() == session and REGULAR_OPEN <= ts.time() < close_at]
        if not keep:
            continue
        i = keep[-1]
        value = float(series.iloc[i])
        if value > 0:
            out[symbol] = (value, local[i].time())
    return out


def intraday_closes_from_frame(frame, symbols: list[str], session: date, interval: str = "5m", stale: set[str] | None = None) -> dict[str, float]:
    """{티커: 그 세션 정규장 마지막 장중 봉의 종가}. 5분 봉이면 15:55 봉(조기 폐장 12:55), 1시간 봉이면 15:30 봉(조기 폐장 12:30)이 보통 마지막이다.
    마지막 봉이 fresh_from 보다 앞서 시작하면(오래된 봉) 빼고, stale 집합이 있으면 거기에 넣는다."""
    out: dict[str, float] = {}
    limit = fresh_from(session, interval)
    for symbol, (value, start) in intraday_last_bars_from_frame(frame, symbols, session).items():
        if start < limit:
            if stale is not None:
                stale.add(symbol)
            continue
        out[symbol] = value
    return out


def fill_intraday_closes(bars: Bars, symbols: list[str], session: date, downloader=None) -> dict[str, int]:
    """일봉 종가가 비어 있는(거래량은 있는) 세션 봉을 장중 봉 종가로 채운다. 5분 → (못 채운 것만) 1시간 순서.
    채운 티커는 bars.intraday 에 넣는다. 장중 봉도 없거나 마지막 장중 봉이 오래된(마감 직전이 아닌) 종목은 그대로 두어(종가 None)
    순위에서 빠진다. 오래된 봉은 1시간 봉으로도 다시 채우지 않는다. 단계별 개수를 돌려준다."""
    downloader = downloader or download_intraday
    counts = {"empty": 0, "5m": 0, "1h": 0, "dropped": 0, "stale": 0}
    pending = [s for s in symbols if session_bar_without_close(bars.get(s, []), session)]
    counts["empty"] = len(pending)
    stale_all: list[str] = []
    for interval in INTRADAY_INTERVALS:
        if not pending:
            break
        stale: set[str] = set()
        try:
            found = intraday_closes_from_frame(downloader(pending, session, interval), pending, session, interval, stale)
        except Exception as exc:  # noqa: BLE001 - 장중 봉을 못 받아도 일봉 결과는 살린다
            log(f"장중 {interval} 봉을 받지 못했습니다: {exc}")
            found = {}
        stale_all.extend(sorted(stale))
        for symbol, close in found.items():
            rows = bars[symbol]
            idx = next(i for i, bar in enumerate(rows) if bar[0] == session)
            rows[idx] = (session, close, rows[idx][2])
            bars.intraday.add(symbol)
        counts[interval] = len(found)
        pending = [s for s in pending if s not in found and s not in stale]
    counts["stale"] = len(stale_all)
    counts["dropped"] = len(pending) + len(stale_all)
    if counts["empty"]:
        log(f"{session} 일봉 종가가 빈 {counts['empty']}종목 중 장중 종가로 채움 {len(bars.intraday)}(5분 {counts['5m']}, 1시간 {counts['1h']}), 뺌 {counts['dropped']}(장중 봉 없음 {len(pending)}, 마지막 장중 봉이 오래됨 {counts['stale']}).")
    if stale_all:
        log(f"마지막 장중 봉이 오래되어(마감 직전 봉 없음) 뺀 종목 {len(stale_all)}: {', '.join(stale_all[:10])}{' …' if len(stale_all) > 10 else ''}")
    return counts


def session_bar_without_close(rows: list[tuple], session: date) -> bool:
    """그 세션 봉이 있고 거래량은 있는데 종가가 비어 있는가."""
    return any(bar[0] == session and bar[1] is None and bar[2] > 0 for bar in rows)


def fetch_all(symbols: list[str], session: date, sleep=None, intraday=None) -> Bars:
    """전체를 한 번 받고, 그 세션 봉이 아예 빠진 티커만 FETCH_RETRIES 번 더 받는다.
    봉은 있는데 종가만 빈 티커는 다시 받아도 같으므로(야후가 아직 안 채움) 장중 봉으로 채운다(fill_intraday_closes)."""
    import time as _time

    sleep = sleep or _time.sleep
    bars = Bars(bars_from_frame(download(symbols, session), symbols))
    for attempt in range(FETCH_RETRIES):
        todo = [s for s in symbols if not any(bar[0] == session for bar in bars.get(s, []))]
        if not todo:
            break
        log(f"{len(todo)}종목을 다시 받습니다({attempt + 1}/{FETCH_RETRIES}).")
        sleep(FETCH_RETRY_SLEEP_SEC * (attempt + 1))
        bars.update(bars_from_frame(download(todo, session), todo))
    fill_intraday_closes(bars, symbols, session, intraday)
    return bars


def quote_for(bars: list[tuple], session: date) -> dict | None:
    """그 세션의 종가·직전 종가·등락률·거래량·거래대금. 그날 봉이 없거나 종가가 비어 있으면 None(받지 못한 것으로 본다).
    직전 종가는 일봉의 진짜 종가여야 한다(비어 있으면 None)."""
    idx = next((i for i, bar in enumerate(bars) if bar[0] == session), None)
    if idx is None or idx == 0:
        return None
    _, close, volume = bars[idx]
    prev = bars[idx - 1][1]
    if close is None or prev is None or prev <= 0 or close <= 0 or volume <= 0:
        return None
    return {
        "close": round(close, 4),
        "prevClose": round(prev, 4),
        "changePct": round((close / prev - 1) * 100, 4),
        "volume": int(volume),
        "valueUsd": round(close * volume, 0),
        "prevDate": bars[idx - 1][0].isoformat(),
    }


# ── 순위 ────────────────────────────────────────────────────────────────
def top_by_value(rows: list[dict], n: int = TOP_N) -> list[dict]:
    return sorted(rows, key=lambda r: (-r["valueUsd"], r["symbol"]))[:n]


def top_gainers(rows: list[dict], n: int = TOP_N, min_value: float = MIN_GAINER_VALUE_USD) -> list[dict]:
    eligible = [r for r in rows if r["valueUsd"] >= min_value]
    return sorted(eligible, key=lambda r: (-r["changePct"], -r["valueUsd"], r["symbol"]))[:n]


def sector_breakdown(items: list[dict]) -> list[dict]:
    """누적바·범례용 섹터별 개수. 많은 순, 같으면 목록에서 먼저 나온 순. 합은 항상 len(items)."""
    order: dict[str, int] = {}
    counts: dict[str, int] = {}
    for i, item in enumerate(items):
        order.setdefault(item["sector"], i)
        counts[item["sector"]] = counts.get(item["sector"], 0) + 1
    return [{"sector": s, "count": counts[s]} for s in sorted(counts, key=lambda s: (-counts[s], order[s]))]


def ranked(items: list[dict]) -> list[dict]:
    return [{"rank": i + 1, **item} for i, item in enumerate(items)]


# ── 원/달러 ──────────────────────────────────────────────────────────────
def usdkrw_from_briefs(briefs_dir: Path | None, today: date) -> dict | None:
    """가장 최근 브리핑(오늘 이하)의 원/달러(KRW) 종가. v17 홈 타일과 같은 값이다."""
    if not briefs_dir or not briefs_dir.is_dir():
        return None
    days = sorted((p.name for p in briefs_dir.iterdir() if p.is_dir() and len(p.name) == 10 and p.name <= today.isoformat()), reverse=True)
    for name in days[:15]:
        try:
            data = load_json(briefs_dir / name / "data.json")
        except Exception:  # noqa: BLE001
            continue
        quote = next((q for q in data.get("quotes", []) if q.get("id") == "KRW"), None)
        if quote and isinstance(quote.get("close"), (int, float)) and quote["close"] > 0:
            fx = data.get("fx") or {}
            return {"rate": float(quote["close"]), "source": "brief", "date": name, "provisional": fx.get("final") is False}
    return None


def usdkrw_live() -> dict | None:
    try:
        import naver_prices

        live = naver_prices.fetch_naver_fx_live()
        return {"rate": float(live["price"]), "source": "hana_live", "date": live["date"].isoformat(), "provisional": True}
    except Exception as exc:  # noqa: BLE001
        log(f"원/달러 현재 고시를 받지 못했습니다: {exc}")
        return None


# ── 조립 ────────────────────────────────────────────────────────────────
def build_payload(universe: dict, mapping: dict, bars: dict, session: date, fx: dict | None, now: datetime) -> dict:
    entries = universe["tickers"]
    rows: list[dict] = []
    missing: list[str] = []
    intraday = getattr(bars, "intraday", set())
    for entry in entries:
        symbol = entry["symbol"]
        q = quote_for(bars.get(symbol, []), session)
        if q is None:
            missing.append(symbol)
            continue
        groups = entry.get("groups", [])
        row = {**classify(entry, mapping), **q, "isEtf": "etf" in groups or "leveraged" in groups}
        if symbol in intraday:
            row["closeSource"] = "intraday"
        rows.append(row)
    rate = fx["rate"] if fx else None

    def with_krw(item: dict) -> dict:
        return {**item, "valueKrw": round(item["valueUsd"] * rate) if rate else None}

    by_symbol = {r["symbol"]: r for r in rows}
    sector_rows = []
    etf_missing = []
    for etf in mapping.get("sectorEtfs", []):
        row = by_symbol.get(etf["symbol"])
        if not row:
            etf_missing.append(etf["symbol"])
            continue
        sector_row = {"symbol": etf["symbol"], "name": etf["ko"], "close": row["close"], "prevClose": row["prevClose"], "changePct": row["changePct"]}
        if row.get("closeSource"):
            sector_row["closeSource"] = row["closeSource"]
        sector_rows.append(sector_row)
    sector_rows.sort(key=lambda r: (-r["changePct"], r["symbol"]))

    value_top = [with_krw(r) for r in top_by_value(rows)]
    gainers = [with_krw(r) for r in top_gainers(rows)]
    return {
        "version": VERSION,
        "kind": "close",
        "status": "미국장 마감",
        "session": session.isoformat(),
        "asOf": session_close_utc(session).astimezone(KST).isoformat(),
        "generatedAt": now.astimezone(KST).isoformat(timespec="seconds"),
        "earlyClose": market_calendar.us_early_close(session),
        "source": "yfinance",
        "fx": fx,
        "universe": {"total": len(entries), "received": len(rows), "missing": len(missing), "missingSample": missing[:20], "intradayClose": sum(1 for r in rows if r.get("closeSource") == "intraday")},
        "valueTop": {"basis": "거래대금 기준", "items": ranked(value_top), "sectors": sector_breakdown(value_top)},
        "gainers": {"basis": "거래대금 $%dM 이상" % (MIN_GAINER_VALUE_USD // 1_000_000), "minValueUsd": MIN_GAINER_VALUE_USD, "items": ranked(gainers), "sectors": sector_breakdown(gainers)},
        "sectorEtfs": {"basis": "섹터 ETF 등락률", "items": ranked(sector_rows), "missing": etf_missing},
        "unmapped": sorted(r["symbol"] for r in rows if not r["mapped"]),
    }


def run(out_dir: Path, session: date | None, now: datetime, briefs_dir: Path | None, fetch=None) -> tuple[int, dict]:
    if session is not None:
        reason = market_calendar.us_holiday(session)
        if reason:
            return 2, {"ok": False, "reason": "us_holiday", "message": f"{session} 미국 휴장일({reason})이라 건너뜁니다.", "session": session.isoformat()}
    else:
        session = latest_closed_session(now)
    universe = load_json(UNIVERSE_FILE)
    mapping = load_json(MAP_FILE)
    symbols = [e["symbol"] for e in universe["tickers"]]
    fetch = fetch or fetch_all
    bars = fetch(symbols, session)
    received = sum(1 for s in symbols if quote_for(bars.get(s, []), session))
    if received < len(symbols) * MIN_COVERAGE:
        return 1, {"ok": False, "reason": "data", "message": f"{session} 시세를 {received}/{len(symbols)}종목만 받아 저장하지 않습니다.", "session": session.isoformat()}
    fx = usdkrw_from_briefs(briefs_dir, now.astimezone(KST).date()) or usdkrw_live()
    payload = build_payload(universe, mapping, bars, session, fx, now)
    out_dir.mkdir(parents=True, exist_ok=True)
    target = out_dir / f"{session.isoformat()}.json"
    # 임시 파일 이름은 프로세스마다 다르게(pid + 임의 값). 두 프로세스가 같이 써도 서로의 임시 파일을 덮지 않고, 마지막 교체는 원자적이다.
    tmp = target.with_name(f".{target.name}.{os.getpid()}.{uuid.uuid4().hex}.tmp")
    try:
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        tmp.replace(target)
    finally:
        if tmp.exists():
            tmp.unlink()
    return 0, {"ok": True, "session": session.isoformat(), "received": received, "total": len(symbols), "intradayClose": payload["universe"]["intradayClose"], "file": str(target)}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="미국장 주도섹터 자료를 만듭니다.")
    parser.add_argument("--out", required=True, help="저장 폴더(DATA_DIR/us-sectors).")
    parser.add_argument("--date", help="미국 세션 날짜 YYYY-MM-DD(뉴욕). 생략하면 가장 최근에 끝난 정규장.")
    parser.add_argument("--briefs", help="원/달러를 읽을 브리핑 폴더(DATA_DIR/briefs).")
    args = parser.parse_args(argv)
    now = datetime.now(timezone.utc)
    try:
        code, result = run(Path(args.out), date.fromisoformat(args.date) if args.date else None, now, Path(args.briefs) if args.briefs else None)
    except Exception as exc:  # noqa: BLE001
        log(traceback.format_exc())
        print(json.dumps({"ok": False, "reason": "error", "message": str(exc)}, ensure_ascii=False))
        return 1
    print(json.dumps(result, ensure_ascii=False))
    return code


if __name__ == "__main__":
    raise SystemExit(main())
