"""한국은행 월간 거시 카드(ECOS).

ECOS Open API 의 공개 예시 키('sample', ECOS 개발 가이드에 공개된 키, 요청당 10행 제한)로 받는다.
별도 키를 발급·요청하지 않는다. 환경변수 ECOS_API_KEY 가 있으면 그것을 쓴다(없어도 동작).
· 소비자물가 총지수(901Y009, 2020=100) → 전년동월비 직접 계산
· 실질 GDP 전년동기비(200Y102 / 10211, 원계열)
· 반도체 수출물량지수(403Y002 / 3091AA) vs 수출물가지수 달러기준(402Y014 / 3091AA / D) → 전년동월비
· 기준금리(722Y001 / 0101000)
· 한은 전망: 2026.11.26 경제전망(수정) 보도자료 숫자를 상수로 둔다(링크 포함).
· 시장 예상(컨센서스): 무료·안정적인 공개 출처를 찾지 못해 표시하지 않는다(available False).
"""
from __future__ import annotations

import json
import os
import time
from datetime import date, datetime, timedelta
from pathlib import Path

import requests
from zoneinfo import ZoneInfo

KST = ZoneInfo("Asia/Seoul")

BASE = "https://ecos.bok.or.kr/api/StatisticSearch/{key}/json/kr/{a}/{b}/{stat}/{cycle}/{start}/{end}/{items}"
CACHE_HOURS = 12

BOK_FORECAST = {
    "published": "2026-11-26",
    "title": "경제전망(2026년 11월)",
    "url": "https://www.bok.or.kr/portal/bbs/B0000502/view.do?menuNo=200690&nttId=11067101",
    "gdp": {"2026": 3.9, "2027": 4.1, "2028": 3.0},
    "cpi": {"2026": 2.7, "2027": 2.4, "2028": 2.1},
    "core": {"2026": 2.6},
}


def key() -> str:
    return (os.environ.get("ECOS_API_KEY") or "sample").strip() or "sample"


def fetch_series(stat: str, cycle: str, start: str, end: str, items: str, timeout: int = 20) -> list[tuple[str, float]]:
    """ECOS 한 계열. 예시 키는 요청당 10행이라 list_total_count 를 보고 10행씩 나눠 받는다."""
    out: list[tuple[str, float]] = []
    a, total = 1, None
    while total is None or a <= total:
        url = BASE.format(key=key(), a=a, b=a + 9, stat=stat, cycle=cycle, start=start, end=end, items=items)
        body = requests.get(url, timeout=timeout).json()
        block = body.get("StatisticSearch")
        if not isinstance(block, dict):
            msg = (body.get("RESULT") or {}).get("MESSAGE") if isinstance(body, dict) else None
            if a == 1:
                raise RuntimeError(f"ECOS {stat}: {msg or '응답 없음'}")
            break
        total = int(block.get("list_total_count") or 0)
        for row in block.get("row", []):
            try:
                out.append((str(row["TIME"]), float(row["DATA_VALUE"])))
            except (KeyError, TypeError, ValueError):
                continue
        a += 10
        if a > 60:
            break
        time.sleep(0.2)
    return sorted(dict(out).items())


def yoy_monthly(rows: list[tuple[str, float]]) -> list[dict]:
    """[('202611', 120.4), ...] → 전년동월비 %. 12개월 전 값이 있을 때만."""
    idx = dict(rows)
    out = []
    for t, v in rows:
        prev = f"{int(t[:4]) - 1}{t[4:]}"
        if prev in idx and idx[prev]:
            out.append({"period": t, "value": v, "yoy": round((v / idx[prev] - 1) * 100, 2)})
    return out


def ytd_avg(yoys: list[dict], year: str) -> dict | None:
    vals = [r["yoy"] for r in yoys if r["period"].startswith(year)]
    if not vals:
        return None
    return {"year": year, "avg": round(sum(vals) / len(vals), 2), "periods": len(vals), "through": [r["period"] for r in yoys if r["period"].startswith(year)][-1]}


def label_month(t: str) -> str:
    return f"{t[:4]}.{t[4:6]}" if len(t) >= 6 and "Q" not in t else t.replace("Q", " ") + "분기"


def build(today: date) -> dict:
    y = today.year
    end_m = f"{y}{today.month:02d}"
    errors: list[str] = []
    out: dict = {"available": False, "forecast": BOK_FORECAST, "keyType": "ECOS 공개 예시 키(sample)" if key() == "sample" else "ECOS 키(환경변수)"}

    def safe(name: str, fn):
        try:
            return fn()
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{name}({type(exc).__name__})")
            return None

    cpi = safe("소비자물가", lambda: fetch_series("901Y009", "M", f"{y - 2}01", end_m, "0"))
    if cpi:
        yo = yoy_monthly(cpi)
        year = str(y)
        out["cpi"] = {"recent": yo[-6:], "ytd": ytd_avg(yo, year), "forecast": BOK_FORECAST["cpi"].get(year), "forecastYear": year, "label": "소비자물가 총지수 전년동월비(ECOS 901Y009, 2020=100에서 계산)"}
    gdp = safe("실질GDP", lambda: fetch_series("200Y102", "Q", f"{y - 1}Q1", f"{y}Q4", "10211"))
    if gdp:
        rows = [{"period": t, "yoy": v} for t, v in gdp]
        year = str(y)
        cur = [r["yoy"] for r in rows if r["period"].startswith(year)]
        out["gdp"] = {
            "recent": rows[-5:],
            "ytd": {"year": year, "avg": round(sum(cur) / len(cur), 2), "periods": len(cur), "through": [r["period"] for r in rows if r["period"].startswith(year)][-1]} if cur else None,
            "forecast": BOK_FORECAST["gdp"].get(year),
            "forecastYear": year,
            "label": "실질 GDP 전년동기비(원계열, ECOS 200Y102)",
        }
    vol = safe("반도체 수출물량", lambda: fetch_series("403Y002", "M", f"{y - 2}01", end_m, "3091AA"))
    price = safe("반도체 수출물가", lambda: fetch_series("402Y014", "M", f"{y - 2}01", end_m, "3091AA/D"))
    if vol and price:
        vy, py = {r["period"]: r for r in yoy_monthly(vol)}, {r["period"]: r for r in yoy_monthly(price)}
        common = sorted(set(vy) & set(py))[-6:]
        rows = [{"period": t, "volume": vy[t]["value"], "volumeYoy": vy[t]["yoy"], "price": py[t]["value"], "priceYoy": py[t]["yoy"]} for t in common]
        latest = rows[-1] if rows else None
        read = None
        if latest:
            v, p = latest["volumeYoy"], latest["priceYoy"]
            lead = "가격" if abs(p) > abs(v) else "물량"
            read = f"{label_month(latest['period'])} 반도체 수출은 물량 {v:+.1f}%, 달러 가격 {p:+.1f}%(전년동월비) — {lead} 쪽 변화가 더 큽니다."
        out["semis"] = {"rows": rows, "read": read, "label": "반도체 수출물량지수(403Y002) vs 수출물가지수 달러기준(402Y014), 2020=100, 전년동월비"}
    rate = safe("기준금리", lambda: fetch_series("722Y001", "M", f"{y - 1}{today.month:02d}", end_m, "0101000"))
    if rate:
        last = rate[-1]
        changed = next((t for (t, v), (_, pv) in zip(rate[::-1], rate[-2::-1]) if v != pv), None)
        out["rate"] = {"period": last[0], "value": last[1], "lastChange": changed, "prev": next((v for t, v in reversed(rate) if v != last[1]), None)}
    out["consensus"] = {"available": False, "reason": "시장 예상(컨센서스)은 무료로 안정적으로 받을 공개 출처를 찾지 못해 표시하지 않아요."}
    out["errors"] = errors
    out["available"] = any(k in out for k in ("cpi", "gdp", "semis", "rate"))
    out["fetchedAt"] = datetime.now(KST).isoformat(timespec="seconds")
    out["source"] = "한국은행 ECOS Open API"
    return out


def load(store: Path, today: date, now_ts: float | None = None) -> dict:
    """캐시(store/bok.json)가 12시간 안이면 그대로, 아니면 새로 받는다. 실패하면 이전 캐시를 stale 표시로 돌려준다."""
    path = store / "bok.json"
    now_ts = now_ts or time.time()
    cached = None
    try:
        cached = json.loads(path.read_text(encoding="utf-8"))
        if now_ts - path.stat().st_mtime < CACHE_HOURS * 3600 and cached.get("available"):
            return cached
    except Exception:  # noqa: BLE001
        cached = None
    try:
        fresh = build(today)
    except Exception as exc:  # noqa: BLE001
        fresh = {"available": False, "errors": [type(exc).__name__]}
    if fresh.get("available"):
        store.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(fresh, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)
        return fresh
    if cached:
        cached["stale"] = True
        return cached
    return {"available": False, "forecast": BOK_FORECAST, "errors": fresh.get("errors", []), "consensus": {"available": False, "reason": "시장 예상(컨센서스)은 공개 출처가 없어 표시하지 않아요."}}
