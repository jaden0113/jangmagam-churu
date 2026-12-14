"""미국장 탭 유니버스(pipeline/us_universe.json)를 다시 만든다. 개발용이며 런타임에는 쓰지 않는다.

S&P 500(GICS 섹터·세부 산업)과 나스닥 100(ICB 분류) 구성 종목은 위키백과 표에서 읽고,
많이 거래되는 ETF·레버리지 ETF는 아래 고정 목록을 쓴다. 야후 티커 표기(BRK.B → BRK-B)로 바꿔 저장한다.

    .venv/bin/python pipeline/make_us_universe.py
"""

from __future__ import annotations

import io
import json
from datetime import date
from pathlib import Path

import pandas as pd
import requests

OUT = Path(__file__).parent / "us_universe.json"
HEADERS = {"User-Agent": "Mozilla/5.0 (jangmagam-churu universe builder)"}
SP500_URL = "https://en.wikipedia.org/wiki/List_of_S%26P_500_companies"
NDX_URL = "https://en.wikipedia.org/wiki/List_of_NASDAQ-100_companies"

# 많이 거래되는 ETF(지수·섹터·테마·채권·원자재)와 레버리지·인버스 ETF. 섹터 ETF 19개(us_sector_map.json 의 sectorEtfs)는 반드시 넣는다.
ETFS = [
    "SPY", "QQQ", "IWM", "DIA", "VOO", "IVV", "VTI", "RSP", "EEM", "EFA", "FXI", "KWEB", "EWJ", "EWY", "ARKK",
    "SMH", "SOXX", "XLK", "XLF", "XLE", "XLV", "XLY", "XLP", "XLI", "XLU", "XLB", "XLRE", "XLC", "XBI", "IGV",
    "TAN", "URA", "QTUM", "BOTZ", "LIT", "UFO", "XHB", "KRE", "ITB", "JETS", "GDX", "GLD", "SLV", "USO", "UNG",
    "TLT", "IEF", "SHY", "HYG", "LQD", "IBIT", "ETHA", "FBTC",
]
LEVERAGED = [
    "TQQQ", "SQQQ", "QLD", "PSQ", "SOXL", "SOXS", "SPXL", "SPXS", "UPRO", "SPXU", "SSO", "SDS", "SH", "TNA", "TZA",
    "TECL", "FAS", "FAZ", "LABU", "LABD", "NVDL", "TSLL", "TSLQ", "MSTU", "CONL", "BITX", "UVXY", "VXX", "SVXY",
    "TMF", "YINN", "NUGT", "DUST", "BOIL", "KOLD", "UCO", "SCO", "GUSH",
]


def yahoo(symbol: str) -> str:
    return str(symbol).strip().replace(".", "-")


def read_tables(url: str) -> list[pd.DataFrame]:
    response = requests.get(url, headers=HEADERS, timeout=30)
    response.raise_for_status()
    return pd.read_html(io.StringIO(response.text))


def etf_name(symbol: str) -> str:
    """ETF 영문 이름(야후 longName). 받지 못하면 티커."""
    try:
        import yfinance as yf

        info = yf.Ticker(symbol).info or {}
        return str(info.get("longName") or info.get("shortName") or symbol).strip()
    except Exception:  # noqa: BLE001
        return symbol


def dump(payload: dict) -> str:
    """한 종목을 한 줄로 적어 diff 를 읽기 쉽게 한다."""
    head = {k: v for k, v in payload.items() if k != "tickers"}
    lines = [json.dumps(head, ensure_ascii=False, indent=1)[:-2] + ",", ' "tickers": [']
    rows = [json.dumps(r, ensure_ascii=False) for r in payload["tickers"]]
    lines.append(",\n".join(f"  {row}" for row in rows))
    lines.append(" ]")
    lines.append("}")
    return "\n".join(lines) + "\n"


def main() -> None:
    sp = read_tables(SP500_URL)[0]
    ndx = max(read_tables(NDX_URL), key=len)
    rows: dict[str, dict] = {}
    for _, r in sp.iterrows():
        sym = yahoo(r["Symbol"])
        rows[sym] = {
            "symbol": sym,
            "name": str(r["Security"]).strip(),
            "classification": "GICS",
            "sector": str(r["GICS Sector"]).strip(),
            "industry": str(r["GICS Sub-Industry"]).strip(),
            "groups": ["sp500"],
        }
    sub_col = next(c for c in ndx.columns if str(c).startswith("ICB Subsector"))
    ind_col = next(c for c in ndx.columns if str(c).startswith("ICB Industry"))
    for _, r in ndx.iterrows():
        sym = yahoo(r["Ticker"])
        if sym in rows:
            rows[sym]["groups"].append("ndx100")
            continue
        rows[sym] = {
            "symbol": sym,
            "name": str(r["Company"]).strip(),
            "classification": "ICB",
            "sector": str(r[ind_col]).strip(),
            "industry": str(r[sub_col]).strip(),
            "groups": ["ndx100"],
        }
    for group, symbols in (("etf", ETFS), ("leveraged", LEVERAGED)):
        for sym in symbols:
            if sym not in rows:
                rows[sym] = {"symbol": sym, "name": etf_name(sym), "classification": "ETF", "sector": "", "industry": "", "groups": []}
            if group not in rows[sym]["groups"]:
                rows[sym]["groups"].append(group)
    payload = {
        "version": 1,
        "updated": date.today().isoformat(),
        "sources": {"sp500": SP500_URL, "ndx100": NDX_URL, "etf": "fixed list in make_us_universe.py"},
        "counts": {g: sum(1 for r in rows.values() if g in r["groups"]) for g in ("sp500", "ndx100", "etf", "leveraged")},
        "tickers": sorted(rows.values(), key=lambda r: r["symbol"]),
    }
    OUT.write_text(dump(payload), encoding="utf-8")
    print(json.dumps({"ok": True, "total": len(rows), **payload["counts"]}))


if __name__ == "__main__":
    main()
