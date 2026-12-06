#!/usr/bin/env python3
"""한국거래소(KRX)·NYSE 휴장일 JSON 생성기.

실행: python pipeline/make_holidays.py   (pip install -r pipeline/requirements-dev.txt)
결과: pipeline/market_holidays.json 과 src/lib/market/holidays.json (같은 내용; 파이썬·웹이 각자 읽음)

출처
- KRX: `holidays.XKRX`(KRX 휴장 달력: 공휴일·대체공휴일·선거일·근로자의 날·12/31 연말 휴장) 를 기준으로 하고,
  2026년은 한국거래소 공지(휴장 17일)와 일치하는지 테스트(test_calendar.py)로 확인합니다.
  패키지에는 있으나 근거가 불명확한 날짜는 OVERRIDE_REMOVE 로 뺍니다.
- NYSE: `holidays.XNYS`. 조기 폐장(13:00 ET)은 NYSE 규칙(추수감사절 다음날, 12/24, 7/3)으로 계산합니다.
2027년 이후는 거래소가 공지하기 전의 '법·규칙에 따른 예상'입니다. 해마다 12월에 거래소 공지로 다시 확인하세요.
"""

from __future__ import annotations

import json
from datetime import date, timedelta
from pathlib import Path

import holidays

FIRST, LAST = 2024, 2027
HERE = Path(__file__).parent
TARGETS = [HERE / "market_holidays.json", HERE.parent / "src/lib/market/holidays.json"]

# 거래소 공지로 확인되지 않아 뺀 날짜 (잘못 휴장으로 보는 것보다 거래일로 두는 쪽이 안전: 그날 생성이 실패해도 로그만 남음)
OVERRIDE_REMOVE = {
    date(2027, 5, 3): "근로자의 날(5/1)이 토요일일 때 KRX는 대체 휴장을 두지 않음(2026-11 기준 공지 없음)",
}

KR_NAME = {
    "신정연휴": "신정",
    "설날 전날": "설날 연휴",
    "설날 다음날": "설날 연휴",
    "추석 전날": "추석 연휴",
    "추석 다음날": "추석 연휴",
    "기독탄신일": "성탄절",
    "근로자의날": "근로자의 날",
    "연말휴장일": "연말 휴장",
    "국군의 날": "국군의 날(임시공휴일)",
    "부처님오신날; 어린이날": "어린이날·부처님오신날",
    "부처님오신날 대체 휴일; 어린이날 대체 휴일": "어린이날·부처님오신날 대체공휴일",
}

US_NAME = {
    "New Year's Day": "신년",
    "Martin Luther King Jr. Day": "마틴 루터 킹 데이",
    "Washington's Birthday": "대통령의 날",
    "Good Friday": "성금요일",
    "Memorial Day": "메모리얼 데이",
    "Juneteenth National Independence Day": "준틴스",
    "Independence Day": "독립기념일",
    "Labor Day": "노동절(미국)",
    "Thanksgiving Day": "추수감사절",
    "Christmas Day": "크리스마스",
    "National Day of Mourning for former President Jimmy Carter": "카터 전 대통령 국가 애도의 날",
}


def kr_reason(name: str) -> str:
    name = KR_NAME.get(name, name)
    return name.replace(" 대체 휴일", " 대체공휴일")


def us_reason(name: str) -> str:
    observed = " (observed)" in name
    base = name.replace(" (observed)", "")
    ko = US_NAME.get(base, base)
    return f"{ko}(대체)" if observed else ko


def build() -> dict:
    years = range(FIRST, LAST + 1)
    kr: dict[str, str] = {}
    for d, name in sorted(holidays.XKRX(years=years).items()):
        if d in OVERRIDE_REMOVE or d.weekday() >= 5:
            continue
        kr[d.isoformat()] = kr_reason(name)
    us: dict[str, str] = {}
    for d, name in sorted(holidays.XNYS(years=years).items()):
        if d.weekday() < 5:
            us[d.isoformat()] = us_reason(name)
    early: dict[str, str] = {}
    for y in years:
        # 추수감사절(11월 넷째 목요일) 다음날
        nov = [date(y, 11, d) for d in range(1, 31) if date(y, 11, d).weekday() == 3]
        black = nov[3] + timedelta(days=1)
        early[black.isoformat()] = "추수감사절 다음날"
        xmas_eve = date(y, 12, 24)
        if xmas_eve.weekday() < 5 and xmas_eve.isoformat() not in us:
            early[xmas_eve.isoformat()] = "크리스마스 이브"
        j3, j4 = date(y, 7, 3), date(y, 7, 4)
        if j3.weekday() < 5 and j4.weekday() < 5 and j3.isoformat() not in us:
            early[j3.isoformat()] = "독립기념일 전날"
    return {
        "version": 1,
        "range": [FIRST, LAST],
        "source": f"holidays {holidays.__version__} (XKRX, XNYS) + 거래소 공지 대조 + 보정",
        "note": "2027년은 거래소 공지 전 예상입니다.",
        "removed": {k.isoformat(): v for k, v in OVERRIDE_REMOVE.items()},
        "kr": kr,
        "us": us,
        "usEarlyClose": dict(sorted(early.items())),
    }


def main() -> None:
    data = build()
    text = json.dumps(data, ensure_ascii=False, indent=1) + "\n"
    for target in TARGETS:
        target.write_text(text, encoding="utf-8")
        print("wrote", target)
    print(f"KR {len(data['kr'])}일, US {len(data['us'])}일, 조기폐장 {len(data['usEarlyClose'])}일")


if __name__ == "__main__":
    main()
