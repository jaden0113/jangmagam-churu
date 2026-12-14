"""미국장 주도섹터 결과를 야후 값과 대조한다(개발·검수용, 런타임에는 쓰지 않는다).

    .venv/bin/python pipeline/verify_us_sectors.py --file data/us-sectors/2026-12-11.json

표본 10종목(거래대금 상위 5 + 등락률 상위 5, 겹치면 다음 순위)과 섹터 ETF 19개를
티커별로 따로 받은 야후 일봉(Ticker.history, auto_adjust=False)과 비교한다.
표는 마크다운으로 찍고, 마지막 줄에 JSON 요약을 낸다.
"""

from __future__ import annotations

import argparse
import contextlib
import io
import json
from datetime import date, timedelta
from pathlib import Path

ETF_TOLERANCE_PP = 0.05


def yahoo_day(symbol: str, session: date) -> dict | None:
    import yfinance as yf

    sink = io.StringIO()
    with contextlib.redirect_stderr(sink), contextlib.redirect_stdout(sink):
        t = yf.Ticker(symbol)
        hist = t.history(start=(session - timedelta(days=10)).isoformat(), end=(session + timedelta(days=1)).isoformat(), auto_adjust=False, actions=False)
    rows = [(idx.date(), float(r["Close"]), float(r["Volume"])) for idx, r in hist.iterrows()]
    idx = next((i for i, r in enumerate(rows) if r[0] == session), None)
    if idx is None or idx == 0:
        return None
    return {"close": rows[idx][1], "prev": rows[idx - 1][1], "pct": (rows[idx][1] / rows[idx - 1][1] - 1) * 100, "volume": rows[idx][2]}


def pick_sample(data: dict, n: int = 10) -> list[dict]:
    seen: list[dict] = []
    tops, gains = data["valueTop"]["items"], data["gainers"]["items"]
    for i in range(20):
        for src in (tops, gains):
            if i < len(src) and src[i]["symbol"] not in {s["symbol"] for s in seen} and len(seen) < n:
                seen.append({**src[i], "_from": "거래대금" if src is tops else "등락률"})
    return seen


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--file", required=True)
    args = parser.parse_args()
    data = json.loads(Path(args.file).read_text(encoding="utf-8"))
    session = date.fromisoformat(data["session"])
    print(f"### 표본 10종목 대조 (세션 {session}, 야후 Ticker.history)\n")
    print("| 티커 | 출처 | 우리 종가 | 야후 종가 | 우리 등락률 | 야후 등락률 | 우리 거래량 | 야후 거래량 | 일치 |")
    print("|---|---|---:|---:|---:|---:|---:|---:|:---:|")
    stock_ok = 0
    sample = pick_sample(data)
    for row in sample:
        y = yahoo_day(row["symbol"], session)
        if not y:
            print(f"| {row['symbol']} | {row['_from']} | {row['close']:.2f} | - | {row['changePct']:+.2f}% | - | {row['volume']:,} | - | ✗ |")
            continue
        ok = abs(y["close"] - row["close"]) < 0.006 and abs(y["pct"] - row["changePct"]) < 0.01 and abs(y["volume"] - row["volume"]) <= max(1, 0.001 * y["volume"])
        stock_ok += ok
        print(f"| {row['symbol']} | {row['_from']} | {row['close']:.2f} | {y['close']:.2f} | {row['changePct']:+.2f}% | {y['pct']:+.2f}% | {row['volume']:,} | {int(y['volume']):,} | {'✓' if ok else '✗'} |")
    print(f"\n### 섹터 ETF 19개 (허용 ±{ETF_TOLERANCE_PP}%p)\n")
    print("| 순위 | ETF | 우리 등락률 | 야후 등락률 | 차이(%p) |")
    print("|---:|---|---:|---:|---:|")
    etf_ok, worst = 0, 0.0
    for row in data["sectorEtfs"]["items"]:
        y = yahoo_day(row["symbol"], session)
        if not y:
            print(f"| {row['rank']} | {row['name']} {row['symbol']} | {row['changePct']:+.2f}% | - | - |")
            continue
        diff = abs(y["pct"] - row["changePct"])
        worst = max(worst, diff)
        etf_ok += diff <= ETF_TOLERANCE_PP
        print(f"| {row['rank']} | {row['name']} {row['symbol']} | {row['changePct']:+.2f}% | {y['pct']:+.2f}% | {diff:.4f} |")
    print(json.dumps({"session": str(session), "stocks": f"{stock_ok}/{len(sample)}", "etfs": f"{etf_ok}/{len(data['sectorEtfs']['items'])}", "etfWorstPp": round(worst, 4)}, ensure_ascii=False))
    return 0 if stock_ok == len(sample) and etf_ok == len(data["sectorEtfs"]["items"]) else 1


if __name__ == "__main__":
    raise SystemExit(main())
