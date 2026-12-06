#!/usr/bin/env python3
"""미국 주요 지표 발표(ISM, JOLTS, 고용, CPI, PPI, FOMC)의 KST 시각·컨센서스·실제치·서프라이즈·시장 반응.

``{out}/macro/macro.json`` 을 씁니다. 실제로 받을 수 있는 공개 자료만 씁니다. 못 받으면 비워 두고 이유를 적습니다.

- 일정: BLS 연간 발표 일정(bls.gov/schedule), Fed FOMC 일정(federalreserve.gov), ISM은 발표 규칙(제조업=매월 첫 영업일,
  서비스업=셋째 영업일, 오전 10시 ET)으로 계산. 못 받으면 pipeline/cache/events.json 예비 자료.
- 컨센서스(시장 예상): ForexFactory 주간 캘린더 공개 JSON(nfs.faireconomy.media). **이번 주 일정만** 제공됩니다.
  그 밖의 발표는 '컨센서스 없음'으로 표시하며 만들어 내지 않습니다.
- 실제치: FRED 공개 CSV(BLS·연준 원자료). ISM 실제치는 ISM 사이트가 자동 접근을 막아, ISM 이 PR Newswire 에 내는 공식 보도자료 제목(예: Manufacturing PMI at 55.4%)에서 읽습니다(못 받으면 확인 불가).
- 시장 반응: Yahoo Finance 5분봉(미국 10년물 ^TNX, 달러지수 DX-Y.NYB, 원/달러 KRW=X, 2년물 선물 2YY=F)과
  FRED DGS2(2년물 일간). 발표 직전 봉 대비 +30분, 그리고 발표일 일간 변화.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import traceback
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from zoneinfo import ZoneInfo

import market_calendar

KST = ZoneInfo("Asia/Seoul")
ET = ZoneInfo("America/New_York")
VERSION = 1

FF_URLS = ["https://nfs.faireconomy.media/ff_calendar_thisweek.json"]

TYPES = {
    "FOMC": {"name": "FOMC 금리 결정", "importance": "높음"},
    "EMP": {"name": "미국 고용보고서(NFP)", "importance": "높음"},
    "CPI": {"name": "미국 소비자물가지수(CPI)", "importance": "높음"},
    "PPI": {"name": "미국 생산자물가지수(PPI)", "importance": "보통"},
    "JOLTS": {"name": "미국 구인·이직(JOLTS)", "importance": "보통"},
    "ISM_M": {"name": "ISM 제조업 PMI", "importance": "보통"},
    "ISM_S": {"name": "ISM 서비스업 PMI", "importance": "보통"},
}

# metric: key, 라벨, 단위, 소수 자리, ForexFactory 제목 정규식, 실제치 계산법
METRICS = {
    "EMP": [
        ("nfp", "비농업 고용 증감", "천명", 0, r"^Non-Farm Employment Change", "nfp"),
        ("unrate", "실업률", "%", 1, r"^Unemployment Rate", "unrate"),
        ("ahe", "평균 시간당 임금 (전월비)", "%", 1, r"^Average Hourly Earnings m/m", "ahe"),
    ],
    "CPI": [
        ("cpi_mm", "CPI (전월비)", "%", 1, r"^CPI m/m", "cpi_mm"),
        ("cpi_yy", "CPI (전년비)", "%", 1, r"^CPI y/y", "cpi_yy"),
        ("core_mm", "근원 CPI (전월비)", "%", 1, r"^Core CPI m/m", "core_cpi_mm"),
    ],
    "PPI": [
        ("ppi_mm", "PPI (전월비)", "%", 1, r"^PPI m/m", "ppi_mm"),
        ("core_ppi_mm", "근원 PPI (전월비)", "%", 1, r"^Core PPI m/m", "core_ppi_mm"),
    ],
    "JOLTS": [("jolts", "구인 건수", "백만 건", 2, r"^JOLTS Job Openings", "jolts")],
    "ISM_M": [("ism_m", "ISM 제조업 PMI", "", 1, r"^ISM Manufacturing PMI", "ism_m")],
    "ISM_S": [("ism_s", "ISM 서비스업 PMI", "", 1, r"^ISM Services PMI", "ism_s")],
    "FOMC": [("ffr", "정책금리 (목표 상단)", "%", 2, r"^Federal Funds Rate", "ffr")],
}

REACTION_ASSETS = [
    ("us2y", "미국 2년물 금리", "yield", "2YY=F"),
    ("us10y", "미국 10년물 금리", "yield", "^TNX"),
    ("dxy", "달러지수(DXY)", "pct", "DX-Y.NYB"),
    ("usdkrw", "원/달러", "krw", "KRW=X"),
]


def log(message: str) -> None:
    print(message, file=sys.stderr, flush=True)


def rnd(value: float, digits: int) -> float:
    q = Decimal(1).scaleb(-digits)
    return float(Decimal(str(value)).quantize(q, rounding=ROUND_HALF_UP))


# ------------------------------------------------------------ 일정
def parse_ff_number(text: str | None) -> float | None:
    """ForexFactory 표기('94K', '7.44M', '0.3%', '55.0', '-0.2%')를 숫자로. 단위(K/M/%)는 떼어 낸다."""
    if text is None:
        return None
    s = str(text).strip().replace(",", "")
    if not s:
        return None
    m = re.fullmatch(r"(-?\d+(?:\.\d+)?)\s*([KMB%]?)", s)
    if not m:
        return None
    return float(m.group(1))


def nth_business_day(year: int, month: int, n: int) -> date:
    d = date(year, month, 1)
    count = 0
    while True:
        if market_calendar.is_us_trading_day(d):
            count += 1
            if count == n:
                return d
        d += timedelta(days=1)


def ism_events(start: date, end: date) -> list[dict]:
    out = []
    y, m = start.year, start.month
    while date(y, m, 1) <= end:
        for typ, n in (("ISM_M", 1), ("ISM_S", 3)):
            d = nth_business_day(y, m, n)
            if start <= d <= end:
                out.append({"type": typ, "date": d, "time": "10:00", "ref": f"{y}-{m - 1:02d}" if m > 1 else f"{y - 1}-12"})
        m += 1
        if m == 13:
            y, m = y + 1, 1
    return out


BLS_NAMES = {
    "Employment Situation": "EMP",
    "Consumer Price Index": "CPI",
    "Producer Price Index": "PPI",
    "Job Openings and Labor Turnover Survey": "JOLTS",
}


def parse_bls_rows(html: str, strip_tags, months: dict[str, int]) -> list[dict]:
    events = []
    names = "|".join(re.escape(n) for n in BLS_NAMES)
    for row in re.findall(r"<tr.*?</tr>", html, re.S):
        text = strip_tags(row)
        m = re.match(rf"^\w+, (\w+) (\d{{1,2}}), (\d{{4}}) (\d{{1,2}}:\d{{2}}) (AM|PM) ({names}) for (\w+) (\d{{4}})$", text)
        if not m:
            continue
        month, day, yr, hhmm, ampm, name, ref_month, ref_year = m.groups()
        if month not in months or ref_month not in months:
            continue
        hour, minute = (int(x) for x in hhmm.split(":"))
        if ampm == "PM" and hour != 12:
            hour += 12
        events.append(
            {
                "type": BLS_NAMES[name],
                "date": date(int(yr), months[month], int(day)),
                "time": f"{hour:02d}:{minute:02d}",
                "ref": f"{int(ref_year)}-{months[ref_month]:02d}",
            }
        )
    return events


def collect_schedule(today: date, notes: list[str]) -> list[dict]:
    import future

    events: list[dict] = []
    for year in sorted({today.year, (today + timedelta(days=40)).year}):
        try:
            html = future.http_get(f"https://www.bls.gov/schedule/{year}/home.htm")
            events += parse_bls_rows(html, future.strip_tags, future.MONTHS)
        except Exception as exc:  # noqa: BLE001
            notes.append(f"BLS {year} 일정 실패({type(exc).__name__})")
            log(f"BLS {year} 일정 실패: {exc}")
    try:
        events += [e for e in future.parse_fomc() if e["type"] == "FOMC"]
    except Exception as exc:  # noqa: BLE001
        notes.append(f"FOMC 일정 실패({type(exc).__name__})")
        log(f"FOMC 일정 실패: {exc}")
    have = {(e["type"], e["date"]) for e in events}
    live_types = {e["type"] for e in events}
    for row in future.load_cache("events.json") or []:
        typ = "EMP" if row["type"] == "EMP" else row["type"]
        if typ in TYPES and typ not in live_types:
            d = date.fromisoformat(row["date"])
            if (typ, d) not in have:
                events.append({"type": typ, "date": d, "time": row.get("time", "08:30"), "ref": row.get("ref", "")})
                notes.append(f"{typ} 일정은 저장된 예비 자료")
    events += ism_events(today - timedelta(days=15), today + timedelta(days=45))
    uniq = {(e["type"], e["date"]): e for e in events}
    return sorted(uniq.values(), key=lambda e: (e["date"], e["time"]))


# ------------------------------------------------------------ 컨센서스(ForexFactory)
def fetch_consensus(notes: list[str]) -> list[dict]:
    import future

    for url in FF_URLS:
        try:
            rows = json.loads(future.http_get(url, timeout=25, tries=2))
            if isinstance(rows, list):
                return [r for r in rows if r.get("country") == "USD"]
        except Exception as exc:  # noqa: BLE001
            notes.append(f"컨센서스 캘린더 실패({type(exc).__name__})")
            log(f"컨센서스 실패: {exc}")
    return []


def match_consensus(ff_rows: list[dict], typ: str, et_date: date, pattern: str) -> dict | None:
    for row in ff_rows:
        if not re.search(pattern, row.get("title", ""), re.I):
            continue
        try:
            when = datetime.fromisoformat(row["date"]).astimezone(ET).date()
        except (KeyError, ValueError):
            continue
        if abs((when - et_date).days) <= 0:
            return row
    return None


# ------------------------------------------------------------ 실제치(FRED)
def fred_csv(series_id: str, since: str) -> dict[str, float]:
    import future

    text = future.http_get(f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={series_id}&cosd={since}", timeout=30, tries=4)
    out: dict[str, float] = {}
    for line in text.strip().splitlines()[1:]:
        parts = line.split(",")
        if len(parts) == 2 and parts[1].strip() not in ("", "."):
            try:
                out[parts[0]] = float(parts[1])
            except ValueError:
                pass
    return out


def prev_month(ym: str) -> str:
    y, m = int(ym[:4]), int(ym[5:7])
    return f"{y - 1}-12" if m == 1 else f"{y}-{m - 1:02d}"


def year_ago(ym: str) -> str:
    return f"{int(ym[:4]) - 1}-{ym[5:7]}"


class Fred:
    """FRED 시리즈를 받아 온다. 일시 오류로 못 받으면 마지막으로 받은 값(디스크 보관본)을 대신 쓴다.
    errors 는 서버 로그용 원문이며 화면에는 내보내지 않는다(화면에는 친절한 안내만)."""

    def __init__(self, since: str, store: Path | None = None):
        self.since = since
        self.store = store
        self.cache: dict[str, dict[str, float]] = {}
        self.errors: list[str] = []
        self.failed: set[str] = set()
        self._disk: dict[str, dict[str, float]] | None = None

    def _load_disk(self) -> dict[str, dict[str, float]]:
        if self._disk is None:
            try:
                self._disk = json.loads(self.store.read_text(encoding="utf-8")) if self.store and self.store.exists() else {}
            except (OSError, ValueError):
                self._disk = {}
        return self._disk

    def _save_disk(self, sid: str, series: dict[str, float]) -> None:
        if not self.store or not series:
            return
        disk = self._load_disk()
        disk[sid] = series
        try:
            tmp = self.store.with_suffix(f".{__import__('os').getpid()}.tmp")
            tmp.write_text(json.dumps(disk), encoding="utf-8")
            tmp.replace(self.store)
        except OSError:
            pass

    def get(self, sid: str) -> dict[str, float]:
        if sid not in self.cache:
            try:
                self.cache[sid] = fred_csv(sid, self.since)
                self._save_disk(sid, self.cache[sid])
            except Exception as exc:  # noqa: BLE001
                self.failed.add(sid)
                self.errors.append(f"FRED {sid}({type(exc).__name__}: {str(exc)[:120]})")
                log(f"FRED {sid} 실패: {exc}")
                self.cache[sid] = dict(self._load_disk().get(sid, {}))
        return self.cache[sid]


def pct_change(series: dict[str, float], ym: str, lag_key: str, digits: int = 1) -> float | None:
    cur, base = series.get(f"{ym}-01"), series.get(f"{lag_key}-01")
    if cur is None or base is None or base == 0:
        return None
    return rnd((cur / base - 1) * 100, digits)


ISM_ORG_URL = "https://www.prnewswire.com/news/institute-for-supply-management/"
ISM_MONTHS = {m: i for i, m in enumerate("january february march april may june july august september october november december".split(), 1)}
ISM_LINK = re.compile(
    r"/news-releases/(manufacturing|services)-pmi-at-(\d+(?:-\d+)?)-(" + "|".join(ISM_MONTHS) + r")-(\d{4})-ism-(?:manufacturing|services)-pmi-report"
)


def parse_ism_links(html: str) -> dict[tuple[str, str], float]:
    """PR Newswire 의 ISM 보도자료 링크(slug)에서 월별 PMI 를 읽는다. 예) manufacturing-pmi-at-55-4-november-2026-ism-manufacturing-pmi-report
    → {("ISM_M", "2026-11"): 55.4}. 제목에 지수가 들어 있는 ISM 공식 보도자료만 쓰므로 숫자를 따로 추정하지 않는다."""
    out: dict[tuple[str, str], float] = {}
    for kind, value, month, year in ISM_LINK.findall(html):
        typ = "ISM_M" if kind == "manufacturing" else "ISM_S"
        try:
            out[(typ, f"{year}-{ISM_MONTHS[month]:02d}")] = float(value.replace("-", "."))
        except ValueError:
            continue
    return out


def fetch_ism_actuals(notes: list[str]) -> dict[tuple[str, str], float] | None:
    """ISM 사이트는 자동 접근을 막지만 ISM 이 PR Newswire 에 내는 공식 보도자료 목록은 공개돼 있다. 못 받으면 None."""
    import requests

    try:
        response = requests.get(ISM_ORG_URL, headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36"}, timeout=20)
        response.raise_for_status()
        found = parse_ism_links(response.text)
        if not found:
            raise RuntimeError("ISM 보도자료 목록에서 지수를 찾지 못했습니다")
        return found
    except Exception as exc:  # noqa: BLE001
        notes.append(f"ISM 보도자료({type(exc).__name__})")
        return None


def actual_values(kind: str, ref: str, fred: Fred, decision: date | None = None, ism: dict | None = None) -> tuple[float | None, float | None]:
    """(실제치, 직전치). 아직 FRED에 없으면 (None, 직전치 또는 None)."""
    if not ref and kind != "ffr":
        return None, None
    if kind in ("ism_m", "ism_s"):
        typ = "ISM_M" if kind == "ism_m" else "ISM_S"
        ism = ism or {}
        return ism.get((typ, ref)), ism.get((typ, prev_month(ref)))
    if kind == "nfp":
        s = fred.get("PAYEMS")
        cur, prev, prev2 = s.get(f"{ref}-01"), s.get(f"{prev_month(ref)}-01"), s.get(f"{prev_month(prev_month(ref))}-01")
        prior = rnd(prev - prev2, 0) if prev is not None and prev2 is not None else None
        return (rnd(cur - prev, 0) if cur is not None and prev is not None else None), prior
    if kind == "unrate":
        s = fred.get("UNRATE")
        return s.get(f"{ref}-01"), s.get(f"{prev_month(ref)}-01")
    if kind == "ahe":
        s = fred.get("CES0500000003")
        return pct_change(s, ref, prev_month(ref)), pct_change(s, prev_month(ref), prev_month(prev_month(ref)))
    if kind in ("cpi_mm", "core_cpi_mm", "ppi_mm", "core_ppi_mm"):
        sid = {"cpi_mm": "CPIAUCSL", "core_cpi_mm": "CPILFESL", "ppi_mm": "PPIFIS", "core_ppi_mm": "PPIFES"}[kind]
        s = fred.get(sid)
        return pct_change(s, ref, prev_month(ref)), pct_change(s, prev_month(ref), prev_month(prev_month(ref)))
    if kind == "cpi_yy":
        s = fred.get("CPIAUCNS")
        return pct_change(s, ref, year_ago(ref)), pct_change(s, prev_month(ref), year_ago(prev_month(ref)))
    if kind == "jolts":
        s = fred.get("JTSJOL")
        cur, prev = s.get(f"{ref}-01"), s.get(f"{prev_month(ref)}-01")
        return (rnd(cur / 1000, 2) if cur is not None else None), (rnd(prev / 1000, 2) if prev is not None else None)
    if kind == "ffr" and decision is not None:
        s = fred.get("DFEDTARU")
        earlier = sorted(k for k in s if k <= decision.isoformat())
        before = s[earlier[-1]] if earlier else None
        after = s.get((decision + timedelta(days=1)).isoformat())  # 변경은 결정 다음 날부터 적용되어 FRED에 올라옴
        return after, before
    return None, None


# ------------------------------------------------------------ 서프라이즈
def surprise(actual: float | None, consensus: float | None, digits: int) -> tuple[float | None, str | None]:
    if actual is None or consensus is None:
        return None, None
    diff = rnd(actual - consensus, digits)
    if diff > 0:
        return diff, "상회"
    if diff < 0:
        return diff, "하회"
    return 0.0, "부합"


# ------------------------------------------------------------ 시장 반응
def reaction_from_series(
    bars: list[tuple[datetime, float]], release: datetime, now: datetime, minutes: int = 30, bar_minutes: int = 5
) -> dict | None:
    """bars: (봉 시작 시각 UTC, 종가). 발표 직전 봉의 종가 → 발표 +minutes 분 시점(아직이면 지금까지) 봉의 종가."""
    if not bars:
        return None
    bars = sorted(bars, key=lambda b: b[0])
    release = release.astimezone(timezone.utc)
    before = [b for b in bars if b[0] + timedelta(minutes=bar_minutes) <= release]
    if not before or release - (before[-1][0] + timedelta(minutes=bar_minutes)) > timedelta(minutes=bar_minutes * 3):
        return None
    base = before[-1][1]
    limit = min(now.astimezone(timezone.utc), release + timedelta(minutes=minutes))
    after = [b for b in bars if b[0] + timedelta(minutes=bar_minutes) <= limit and b[0] >= release - timedelta(minutes=bar_minutes)]
    if not after:
        return None
    last = after[-1]
    elapsed = int(round(((last[0] + timedelta(minutes=bar_minutes)) - release).total_seconds() / 60))
    return {"before": base, "after": last[1], "elapsedMin": max(elapsed, 0), "complete": elapsed >= minutes}


def daily_change(closes: dict[str, float], day: date) -> dict | None:
    key = day.isoformat()
    if key not in closes:
        return None
    earlier = sorted(k for k in closes if k < key)
    if not earlier:
        return None
    return {"prev": closes[earlier[-1]], "close": closes[key]}


def delta_item(kind: str, before: float, after: float) -> dict:
    if kind == "yield":
        return {"delta": rnd((after - before) * 100, 1), "unit": "bp"}
    if kind == "krw":
        return {"delta": rnd(after - before, 2), "unit": "원", "pct": rnd((after / before - 1) * 100, 2)}
    return {"delta": rnd((after / before - 1) * 100, 2), "unit": "%"}


def fetch_market(now: datetime, notes: list[str]) -> dict:
    """자산별 5분봉(최근 20일)과 일봉."""
    import yfinance as yf

    out: dict[str, dict] = {}
    for key, _label, _kind, ticker in REACTION_ASSETS:
        entry: dict = {"intraday": [], "daily": {}}
        try:
            frame = yf.download(ticker, start=(datetime.now(timezone.utc) - timedelta(days=25)).date().isoformat(), interval="5m", progress=False, auto_adjust=False, threads=False)
            if frame is not None and not frame.empty:
                close = frame["Close"]
                close = close.iloc[:, 0] if hasattr(close, "columns") else close
                entry["intraday"] = [(ts.to_pydatetime().astimezone(timezone.utc), float(v)) for ts, v in close.dropna().items()]
        except Exception as exc:  # noqa: BLE001
            notes.append(f"{ticker} 5분봉 실패({type(exc).__name__})")
            log(f"{ticker} 5분봉 실패: {exc}")
        try:
            frame = yf.download(ticker, period="2mo", interval="1d", progress=False, auto_adjust=False, threads=False)
            if frame is not None and not frame.empty:
                close = frame["Close"]
                close = close.iloc[:, 0] if hasattr(close, "columns") else close
                entry["daily"] = {ts.date().isoformat(): float(v) for ts, v in close.dropna().items()}
        except Exception as exc:  # noqa: BLE001
            log(f"{ticker} 일봉 실패: {exc}")
        out[key] = entry
    return out


def build_reaction(release: datetime, now: datetime, market: dict, dgs2: dict[str, float]) -> dict | None:
    if now < release + timedelta(minutes=5):
        return None
    items = []
    et_day = release.astimezone(ET).date()
    for key, label, kind, _ticker in REACTION_ASSETS:
        data = market.get(key) or {}
        item: dict = {"key": key, "label": label, "kind": kind, "m30": None, "day": None}
        r = reaction_from_series(data.get("intraday") or [], release, now)
        if r:
            item["m30"] = {**delta_item(kind, r["before"], r["after"]), "after": r["after"], "elapsedMin": r["elapsedMin"], "complete": r["complete"]}
        series = data.get("daily") or {}
        if key == "us2y" and not series:
            series = dgs2
        d = daily_change(series, et_day)
        if d and (et_day < now.astimezone(ET).date() or now.astimezone(ET).hour >= 17):
            item["day"] = {**delta_item(kind, d["prev"], d["close"]), "close": d["close"]}
        elif key == "us2y" and dgs2:
            d = daily_change(dgs2, et_day)
            if d and et_day < now.astimezone(ET).date():
                item["day"] = {**delta_item(kind, d["prev"], d["close"]), "close": d["close"], "source": "FRED DGS2"}
        items.append(item)
    if not any(i["m30"] or i["day"] for i in items):
        return None
    return {"basis": "발표 직전 5분봉 종가 대비 +30분(진행 중이면 지금까지), 그리고 발표일(미국 현지) 일간 변화", "items": items}


# ------------------------------------------------------------ 조립
def build(now: datetime, store_dir: Path | None = None) -> dict:
    notes: list[str] = []
    today = now.astimezone(ET).date()
    schedule = collect_schedule(today, notes)
    ff = fetch_consensus(notes)
    fred = Fred((today - timedelta(days=500)).isoformat(), (store_dir / "fred-cache.json") if store_dir else None)
    market = fetch_market(now, notes) if any(abs((e["date"] - today).days) <= 12 for e in schedule) else {}
    dgs2 = {}
    try:
        dgs2 = fred.get("DGS2")
    except Exception:  # noqa: BLE001
        pass

    events = []
    horizon_lo, horizon_hi = today - timedelta(days=10), today + timedelta(days=30)
    ism: dict[tuple[str, str], float] | None = {}
    if any(e["type"] in ("ISM_M", "ISM_S") and horizon_lo <= e["date"] <= today for e in schedule):
        ism = fetch_ism_actuals(notes)
    for e in schedule:
        if not (horizon_lo <= e["date"] <= horizon_hi):
            continue
        hh, mm = (int(x) for x in e["time"].split(":"))
        release = datetime(e["date"].year, e["date"].month, e["date"].day, hh, mm, tzinfo=ET)
        et_date = e["date"]
        metrics = []
        any_actual = False
        any_consensus = False
        for key, label, unit, digits, pattern, kind in METRICS[e["type"]]:
            row = match_consensus(ff, e["type"], et_date, pattern)
            consensus = parse_ff_number(row.get("forecast")) if row else None
            ff_prev = parse_ff_number(row.get("previous")) if row else None
            actual, prior = (None, None)
            if kind:
                actual, prior = actual_values(kind, e.get("ref", ""), fred, decision=et_date, ism=ism)
            previous = prior if prior is not None else ff_prev
            if kind == "ffr" and actual is not None and prior is not None and actual == prior and release > now:
                actual = None
            if release > now:
                actual = None
            diff, verdict = surprise(actual, consensus, digits)
            any_actual |= actual is not None
            any_consensus |= consensus is not None
            metrics.append(
                {
                    "key": key,
                    "label": label,
                    "unit": unit,
                    "decimals": digits,
                    "consensus": consensus,
                    "previous": previous,
                    "actual": actual,
                    "surprise": diff,
                    "verdict": verdict,
                }
            )
        actual_possible = e["type"] not in ("ISM_M", "ISM_S") or ism is not None
        if release > now:
            status = "upcoming"
        elif any_actual:
            status = "released"
        elif not actual_possible:
            status = "released_no_actual"
        else:
            status = "pending"
        ev_notes = []
        if not any_consensus:
            ev_notes.append(
                "컨센서스 없음: 무료 공개 출처(ForexFactory 주간 캘린더)가 이번 주 일정만 제공하며, 이 발표는 아직 포함되지 않았거나 예상치가 비어 있습니다."
                if release > now - timedelta(days=2)
                else "컨센서스 없음: 발표 당시 무료 출처에 예상치를 보관하지 못했습니다."
            )
        if not actual_possible and release <= now:
            ev_notes.append("실제치 확인 불가: ISM 보도자료 목록(PR Newswire)을 이번에는 받지 못했습니다. 자동으로 다시 시도합니다.")
        if e["type"] == "FOMC" and release <= now and not any_actual:
            ev_notes.append("실제치 확인 중: 연준 정책금리가 공개 출처(FRED)에 올라오기를 기다리고 있어요. 자동으로 계속 확인해요.")
        elif status == "pending":
            where = "ISM 보도자료(PR Newswire)" if e["type"] in ("ISM_M", "ISM_S") else "공개 출처(FRED)"
            ev_notes.append(f"실제치 확인 중: 발표 직후에는 {where}에 값이 올라오기까지 시간이 걸려요. 몇 분마다 자동으로 다시 확인해요.")
        reaction = build_reaction(release, now, market, dgs2) if market and release <= now else None
        events.append(
            {
                "id": f"{e['type']}-{e['date'].isoformat()}",
                "type": e["type"],
                "name": TYPES[e["type"]]["name"],
                "importance": TYPES[e["type"]]["importance"],
                "ref": e.get("ref", ""),
                "releaseEt": release.isoformat(),
                "releaseKst": release.astimezone(KST).isoformat(),
                "releaseMs": int(release.timestamp() * 1000),
                "status": status,
                "consensusAvailable": any_consensus,
                "metrics": metrics,
                "reaction": reaction,
                "notes": ev_notes,
            }
        )
    return {
        "version": VERSION,
        "generatedAt": datetime.now(KST).isoformat(timespec="seconds"),
        "generatedMs": int(now.timestamp() * 1000),
        "sources": {
            "schedule": "BLS 연간 발표 일정(bls.gov/schedule), Fed FOMC 일정(federalreserve.gov), ISM은 발표 규칙으로 계산",
            "consensus": "ForexFactory 주간 캘린더 공개 JSON — 이번 주 일정만 제공",
            "actual": "FRED 공개 CSV(BLS·연준 원자료). ISM 지수는 ISM 이 PR Newswire 에 내는 공식 보도자료(제목의 PMI 수치)",
            "reaction": "Yahoo Finance 5분봉·일봉(미국 10년물 ^TNX, DXY, 원/달러, 2년물 선물), FRED DGS2",
        },
        # 화면에는 친절한 안내만. 원문 오류는 diagnostics 로 따로 돌려줘 서버 로그에만 남긴다.
        "notes": ["일부 자료는 이번 갱신에서 받지 못해 비워 두거나 직전 값으로 보여 줘요. 몇 분마다 자동으로 다시 받아요."] if (notes or fred.errors) else [],
        "events": events,
        "diagnostics": notes + fred.errors,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="미국 주요 지표 발표 일정·컨센서스·실제치·반응")
    parser.add_argument("--out", required=True, help="macro.json 을 쓸 폴더(예: /data/macro)")
    parser.add_argument("--now", help="테스트용 기준 시각(ISO, 예: 2026-11-20T12:00:00+00:00)")
    args = parser.parse_args(argv)
    now = datetime.fromisoformat(args.now).astimezone(timezone.utc) if args.now else datetime.now(timezone.utc)
    try:
        data = build(now, Path(args.out))
    except Exception as exc:  # noqa: BLE001
        traceback.print_exc()
        print(json.dumps({"ok": False, "message": f"{type(exc).__name__}: {exc}"}, ensure_ascii=False))
        return 1
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    tmp = out / f"macro.json.{__import__('os').getpid()}.tmp"
    diagnostics = data.pop("diagnostics", [])
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    tmp.replace(out / "macro.json")
    print(json.dumps({"ok": True, "events": len(data["events"]), "message": f"이벤트 {len(data['events'])}건", "diagnostics": diagnostics}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
