"""마감 브리프의 한국 종목·지수 종가·전일 종가가 네이버(KRX) 일봉과 같은지 확인한다.

16:30 에 만든 브리프는 네이버 일봉의 '오늘 봉'이 아직 확정되기 전 값을 쓸 수 있다
(2026-12-01 삼성전자 16:30 191,800 ↔ 확정 194,800, SK하이닉스는 전일 종가 그대로 1,249,000).
이 스크립트는 저녁에 다시 대조해, 다르면 mismatches 에 담아 돌려준다(고치는 일은 호출한 쪽이 한다).

usage: verify_close.py --out BRIEFS_DIR --date YYYY-MM-DD   → 마지막 줄에 JSON 한 줄
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import date, timedelta
from pathlib import Path

import naver_prices


def code_of(ticker: str) -> str | None:
    """한국 종목은 6자리 코드, 코스피·코스닥 지수는 'KOSPI'/'KOSDAQ'. 그 밖은 None."""
    return naver_prices.naver_code(ticker) or naver_prices.naver_index_code(ticker)


def find_mismatches(quotes: list[dict], bars_by_code: dict[str, list[tuple[date, float]]], day: date, tolerance: float = 0.5) -> list[dict]:
    """브리프의 quotes(close, prevClose) 와 네이버 일봉(종가, 직전 봉 종가)을 비교한다. 일봉에 그 날이 없으면 비교하지 않는다.
    지수는 소수 둘째 자리까지 쓰므로 허용 오차를 0.006 으로 줄인다."""
    out: list[dict] = []
    for quote in quotes:
        code = code_of(str(quote.get("ticker", "")))
        bars = bars_by_code.get(code or "")
        if not code or not bars:
            continue
        tol = 0.006 if code in naver_prices.INDEX_CODES.values() else tolerance
        official = naver_prices.official_change(bars, day)
        if not official:
            continue
        close, prev, prev_day = official
        if abs(float(quote["close"]) - close) > tol or abs(float(quote["prevClose"]) - prev) > tol:
            out.append(
                {
                    "id": quote["id"],
                    "briefClose": float(quote["close"]),
                    "briefPrevClose": float(quote["prevClose"]),
                    "naverClose": close,
                    "naverPrevClose": prev,
                    "naverPrevDate": prev_day.isoformat(),
                }
            )
    return out


def find_inconsistencies(brief: dict, tolerance: float = 0.5) -> list[str]:
    """한 브리프 안에서 같은 날 같은 종목의 종가가 화면마다 다른지 본다(홈 타일·헤드라인 = quotes, 기술적 분석 마지막 봉 = technical,
    인사이트가 쓴 종가 = insights.krClose). 한 번 만들 때 일봉을 한 번만 읽어 나눠 쓰므로 정상이면 모두 같다.
    다르면 'screens_differ:종목:화면' 문자열을 돌려주고, 호출한 쪽이 브리프를 통째로 다시 만든다(화면별로 따로 고치지 않는다).
    technical·krClose 가 없는 옛 브리프는 비교하지 않는다. 지수는 소수 둘째 자리까지 쓰므로 허용 오차를 0.006 으로 줄인다."""
    out: list[str] = []
    quotes = {str(q.get("id")): q for q in brief.get("quotes", []) if q.get("close") is not None}
    for ticker in (brief.get("technical") or {}).get("tickers", []):
        quote = quotes.get(str(ticker.get("id")))
        if not quote or not ticker.get("ok") or ticker.get("close") is None or ticker.get("market") != "KR":
            continue
        code = code_of(str(quote.get("ticker", "")))
        if not code or ticker.get("asOf") != quote.get("date", brief.get("date")):
            continue
        tol = 0.006 if code in naver_prices.INDEX_CODES.values() else tolerance
        if abs(float(ticker["close"]) - float(quote["close"])) > tol:
            out.append(f"screens_differ:{quote['id']}:technical")
    for code, item in ((brief.get("insights") or {}).get("krClose") or {}).items():
        quote = quotes.get(str(code))
        if not quote or item.get("date") != brief.get("date"):
            continue
        if abs(float(item["close"]) - float(quote["close"])) > tolerance:
            out.append(f"screens_differ:{quote['id']}:insights")
    return out


def check_fx(quotes: list[dict], rows: list[tuple[date, float]], day: date, tolerance: float = 0.005) -> dict:
    """브리프의 원/달러(close·prevClose)를 네이버 하나은행 고시 일별 계열과 대조한다.
    고시는 영업일 단위로 마지막 고시회차까지 이어지고 목록의 마지막 행은 그 값을 따라 움직인다(자정 이후에도).
    그래서 기준일 행이 마지막 행이면 아직 확정이 아니다 → state="pending"(고치지 않음).
    다음 영업일 행이 생긴 뒤에만 final 로 보고 값이 다르면 state="mismatch".
    state: none(브리프에 원/달러 없음) | unavailable(그 날 행이 없음) | pending | ok | mismatch"""
    quote = next((q for q in quotes if q.get("ticker") == "KRW=X"), None)
    if not quote:
        return {"state": "none"}
    days = [d for d, _ in rows]
    if day not in days:
        return {"state": "unavailable"}
    index = days.index(day)
    if index == 0:
        return {"state": "unavailable"}
    if index == len(rows) - 1:
        return {"state": "pending", "naverClose": rows[index][1], "naverPrevClose": rows[index - 1][1], "briefClose": float(quote["close"]), "briefPrevClose": float(quote["prevClose"])}
    close, prev = rows[index][1], rows[index - 1][1]
    info = {"state": "ok", "briefClose": float(quote["close"]), "briefPrevClose": float(quote["prevClose"]), "naverClose": close, "naverPrevClose": prev, "naverPrevDate": days[index - 1].isoformat()}
    if abs(info["briefClose"] - close) > tolerance or abs(info["briefPrevClose"] - prev) > tolerance:
        info["state"] = "mismatch"
    return info


LEGACY_TAG = "마감브리핑"


def legacy_tags(hashtags: list[str], post_text: str) -> list[str]:
    """옛 서비스명 해시태그가 남아 있으면 ['legacy_hashtag']. (이름을 바꾸기 전에 만든 브리프)"""
    found = LEGACY_TAG in [str(tag).lstrip("#") for tag in hashtags] or f"#{LEGACY_TAG}" in post_text
    return ["legacy_hashtag"] if found else []


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("--date", required=True)
    args = parser.parse_args()
    day = date.fromisoformat(args.date)
    path = Path(args.out) / args.date / "data.json"
    if not path.exists():
        print(json.dumps({"ok": False, "reason": "no_brief", "message": f"{args.date} 브리프가 없습니다."}, ensure_ascii=False))
        return 0
    brief = json.loads(path.read_text(encoding="utf-8"))
    quotes = brief.get("quotes", [])
    post = Path(args.out) / args.date / "post.md"
    stale = legacy_tags(brief.get("hashtags", []), post.read_text(encoding="utf-8") if post.exists() else "")
    stale += find_inconsistencies(brief)
    bars_by_code: dict[str, list[tuple[date, float]]] = {}
    errors: list[str] = []
    for quote in quotes:
        code = code_of(str(quote.get("ticker", "")))
        if not code or code in bars_by_code:
            continue
        try:
            bars_by_code[code] = naver_prices.fetch_naver_bars(code, day - timedelta(days=14), day + timedelta(days=1), index=code in naver_prices.INDEX_CODES.values())
        except Exception as exc:  # noqa: BLE001 - 네이버가 안 되면 확인하지 못한 것으로 둔다(재생성하지 않음)
            errors.append(f"{code}: {type(exc).__name__}")
    mismatches = find_mismatches(quotes, bars_by_code, day)
    fx: dict = {"state": "none"}
    if any(q.get("ticker") == "KRW=X" for q in quotes):
        try:
            fx = check_fx(quotes, naver_prices.fetch_naver_fx(60), day)
        except Exception as exc:  # noqa: BLE001 - 못 받으면 확인하지 못한 것으로 둔다(재생성하지 않음)
            fx = {"state": "unavailable"}
            errors.append(f"KRW=X: {type(exc).__name__}")
    print(json.dumps({"ok": not errors, "checked": sorted(bars_by_code), "errors": errors, "mismatches": mismatches, "stale": stale, "fx": fx}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
