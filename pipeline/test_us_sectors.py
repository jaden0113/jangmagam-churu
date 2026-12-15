"""미국장 주도섹터(us_sectors.py) 테스트. 네트워크 없이 가짜 일봉으로 돈다."""

from __future__ import annotations

import json
import tempfile
import unittest
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path

import us_sectors

MAPPING = {
    "fallbackSector": "기타",
    "industry": {"Semiconductors": "반도체", "Application Software": "소프트웨어"},
    "sector": {"Energy": "에너지"},
    "tickers": {"NVDA": {"ko": "엔비디아"}, "SOXL": {"ko": "반도체 3배", "sector": "반도체"}},
    "sectorEtfs": [{"symbol": "SMH", "ko": "반도체"}, {"symbol": "XLE", "ko": "에너지"}],
}


def bars(session: date, prev: float, close: float, volume: float) -> list[tuple[date, float, float]]:
    return [(session - timedelta(days=1), prev, volume), (session, close, volume)]


class ClassifyTest(unittest.TestCase):
    def test_mapped_name_and_industry(self):
        info = us_sectors.classify({"symbol": "NVDA", "name": "NVIDIA", "industry": "Semiconductors", "sector": "Information Technology"}, MAPPING)
        self.assertEqual((info["name"], info["sector"], info["mapped"], info["hasKo"]), ("엔비디아", "반도체", True, True))

    def test_ticker_sector_beats_industry(self):
        info = us_sectors.classify({"symbol": "SOXL", "name": "Direxion Semi Bull 3X", "industry": "", "sector": ""}, MAPPING)
        self.assertEqual((info["name"], info["sector"]), ("반도체 3배", "반도체"))

    def test_gics_sector_fallback(self):
        info = us_sectors.classify({"symbol": "XOM", "name": "Exxon Mobil", "industry": "Integrated Oil & Gas", "sector": "Energy"}, MAPPING)
        self.assertEqual((info["name"], info["sector"]), ("Exxon Mobil", "에너지"))

    def test_missing_mapping_uses_gita_and_english_name(self):
        info = us_sectors.classify({"symbol": "ZZZZ", "name": "Zeta Unknown Corp.", "industry": "Something New", "sector": "Other"}, MAPPING)
        self.assertEqual(info["sector"], "기타")
        self.assertEqual(info["name"], "Zeta Unknown Corp.")
        self.assertEqual(info["nameEn"], "Zeta Unknown Corp.")
        self.assertFalse(info["mapped"])
        self.assertFalse(info["hasKo"])

    def test_missing_english_name_uses_ticker(self):
        info = us_sectors.classify({"symbol": "QQQQ"}, {"tickers": {}})
        self.assertEqual((info["name"], info["sector"]), ("QQQQ", "기타"))

    def test_real_map_files_are_consistent(self):
        mapping = us_sectors.load_json(us_sectors.MAP_FILE)
        universe = us_sectors.load_json(us_sectors.UNIVERSE_FILE)
        symbols = {t["symbol"] for t in universe["tickers"]}
        etfs = [e["symbol"] for e in mapping["sectorEtfs"]]
        self.assertEqual(etfs, ["TAN", "IGV", "URA", "XBI", "XLK", "QTUM", "SMH", "BOTZ", "XLY", "LIT", "UFO", "XLRE", "XLU", "XLC", "XLE", "XLF", "IBIT", "XLI", "XHB"])
        self.assertTrue(set(etfs) <= symbols, set(etfs) - symbols)
        for sym in ("SOXL", "SOXS", "TQQQ", "SQQQ", "SPY", "QQQ", "NVDA", "AAPL"):
            self.assertIn(sym, symbols)
        self.assertGreaterEqual(sum(1 for t in universe["tickers"] if "sp500" in t["groups"]), 490)
        self.assertGreaterEqual(sum(1 for t in universe["tickers"] if "ndx100" in t["groups"]), 95)

    def test_every_etf_has_short_korean_name(self):
        # v19 수정 1회차: 칩에서 잘리던 ETF 영문 이름을 짧은 한글 이름으로 바꾼다.
        mapping = us_sectors.load_json(us_sectors.MAP_FILE)
        universe = us_sectors.load_json(us_sectors.UNIVERSE_FILE)
        etfs = [t for t in universe["tickers"] if {"etf", "leveraged"} & set(t["groups"])]
        self.assertEqual(len(etfs), 91)
        missing = [t["symbol"] for t in etfs if not ((mapping["tickers"].get(t["symbol"]) or {}).get("ko"))]
        self.assertEqual(missing, [])
        names = {t["symbol"]: us_sectors.classify(t, mapping)["name"] for t in etfs}
        self.assertEqual(names["SPY"], "S&P 500 ETF")
        self.assertEqual(names["QQQ"], "나스닥100 ETF")
        self.assertEqual(names["SCO"], "원유 숏2배")
        # 칩(360px 2열)에 들어가도록 한글 이름은 짧게 둔다.
        too_long = {s: n for s, n in names.items() if len(n) > 12}
        self.assertEqual(too_long, {})

    def test_inverse_names_use_short_wording(self):
        # v19 수정 2회차: '인버스' 대신 '숏'으로 맞춘다.
        mapping = us_sectors.load_json(us_sectors.MAP_FILE)
        ko = {s: (v.get("ko") or "") for s, v in mapping["tickers"].items()}
        self.assertEqual([s for s, n in ko.items() if "인버스" in n], [])
        self.assertEqual((ko["PSQ"], ko["SH"]), ("나스닥 숏", "S&P 숏"))
        self.assertEqual(ko["LQD"], "투자등급 회사채")

    def test_duplicate_etf_names_are_told_apart_by_ticker(self):
        # v19 수정 2회차: 같은 한글 이름을 쓰는 ETF 가 있으면, 화면이 이름 바로 옆에 티커를 보여 줘야 구분된다.
        # 거래대금 Top 20 칩은 바로 아랫줄 "티커 · 섹터", 등락률 상위는 이름 옆 티커.
        mapping = us_sectors.load_json(us_sectors.MAP_FILE)
        universe = us_sectors.load_json(us_sectors.UNIVERSE_FILE)
        groups: dict[str, list[str]] = {}
        for t in universe["tickers"]:
            if {"etf", "leveraged"} & set(t["groups"]):
                groups.setdefault(us_sectors.classify(t, mapping)["name"], []).append(t["symbol"])
        duplicates = {n: sorted(s) for n, s in groups.items() if len(s) > 1}
        view = (Path(__file__).resolve().parent.parent / "src" / "components" / "us" / "us-sectors-view.tsx").read_text(encoding="utf-8")
        value_cell = view[view.index("function ValueCell"):view.index("function GainerRow")]
        gainer_row = view[view.index("function GainerRow"):view.index("function RankBadge")]
        ticker_shown = "{row.symbol} · {row.sector}" in value_cell and "{row.symbol}</span>" in gainer_row
        if duplicates:
            self.assertTrue(ticker_shown, f"같은 이름의 ETF {duplicates} 를 구분할 티커가 화면에 없습니다")
        # 알려진 중복(운용사만 다른 같은 지수 ETF)은 그대로 두고 티커로 구분한다.
        self.assertEqual(duplicates.get("S&P 500 ETF"), ["IVV", "SPY", "VOO"])


class SessionTest(unittest.TestCase):
    def test_latest_closed_session_winter(self):
        # 2026-12-15(화) 07:00 KST = 12-14(월) 17:00 EST → 12-14 세션
        now = datetime(2026, 12, 14, 22, 0, tzinfo=timezone.utc)
        self.assertEqual(us_sectors.latest_closed_session(now), date(2026, 12, 14))

    def test_before_settle_uses_previous_session(self):
        # 16:10 EST 는 아직 확정 전 → 직전 거래일(금요일)
        now = datetime(2026, 12, 14, 21, 10, tzinfo=timezone.utc)
        self.assertEqual(us_sectors.latest_closed_session(now), date(2026, 12, 11))

    def test_holiday_is_skipped_when_finding_session(self):
        # 2026-12-26(토) 07:00 KST = 12-25(금, 크리스마스) 17:00 EST → 12-24(조기 폐장) 세션
        now = datetime(2026, 12, 25, 22, 0, tzinfo=timezone.utc)
        self.assertEqual(us_sectors.latest_closed_session(now), date(2026, 12, 24))

    def test_explicit_holiday_writes_nothing(self):
        with tempfile.TemporaryDirectory() as tmp:
            called = []
            code, result = us_sectors.run(Path(tmp), date(2026, 12, 25), datetime(2026, 12, 25, 22, 0, tzinfo=timezone.utc), None, fetch=lambda s, d: called.append(1) or {})
            self.assertEqual(code, 2)
            self.assertEqual(result["reason"], "us_holiday")
            self.assertEqual(called, [])
            self.assertEqual(list(Path(tmp).iterdir()), [])

    def test_early_close_time(self):
        self.assertEqual(us_sectors.session_close_utc(date(2026, 11, 27)).hour, 18)  # 13:00 EST
        self.assertEqual(us_sectors.session_close_utc(date(2026, 12, 14)).hour, 21)  # 16:00 EST


class RankingTest(unittest.TestCase):
    def setUp(self):
        self.session = date(2026, 12, 11)
        self.universe = {"tickers": [
            {"symbol": f"T{i:02d}", "name": f"Ticker {i}", "industry": "Semiconductors" if i % 3 == 0 else ("Application Software" if i % 3 == 1 else "Unknown"), "sector": "", "groups": ["sp500"]}
            for i in range(30)
        ] + [
            {"symbol": "PENNY", "name": "Penny Rocket", "industry": "Unknown", "sector": "", "groups": ["sp500"]},
            {"symbol": "SMH", "name": "VanEck Semiconductor ETF", "industry": "", "sector": "", "groups": ["etf"]},
            {"symbol": "XLE", "name": "Energy Select Sector SPDR", "industry": "", "sector": "", "groups": ["etf"]},
            {"symbol": "GONE", "name": "No Data Inc.", "industry": "Semiconductors", "sector": "", "groups": ["sp500"]},
        ]}
        self.bars = {f"T{i:02d}": bars(self.session, 100.0, 100.0 + i * 0.5, 1_000_000 + i * 100_000) for i in range(30)}
        self.bars["PENNY"] = bars(self.session, 1.0, 2.0, 1_000_000)  # +100% 지만 거래대금 $2M
        self.bars["SMH"] = bars(self.session, 200.0, 204.0, 5_000_000)
        self.bars["XLE"] = bars(self.session, 90.0, 89.1, 5_000_000)
        self.bars["GONE"] = [(self.session - timedelta(days=1), 50.0, 1000.0)]  # 그날 봉 없음

    def payload(self, fx=None):
        return us_sectors.build_payload(self.universe, MAPPING, self.bars, self.session, fx or {"rate": 1400.0, "source": "brief"}, datetime(2026, 12, 11, 22, 0, tzinfo=timezone.utc))

    def test_counts_sum_to_twenty_and_match_items(self):
        p = self.payload()
        for block in ("valueTop", "gainers"):
            items, sectors = p[block]["items"], p[block]["sectors"]
            self.assertEqual(len(items), 20)
            self.assertEqual(sum(s["count"] for s in sectors), 20)
            for s in sectors:
                self.assertEqual(s["count"], sum(1 for it in items if it["sector"] == s["sector"]))
            self.assertEqual([it["rank"] for it in items], list(range(1, 21)))

    def test_gainers_exclude_low_value(self):
        p = self.payload()
        symbols = [it["symbol"] for it in p["gainers"]["items"]]
        self.assertNotIn("PENNY", symbols)
        self.assertTrue(all(it["valueUsd"] >= us_sectors.MIN_GAINER_VALUE_USD for it in p["gainers"]["items"]))
        pcts = [it["changePct"] for it in p["gainers"]["items"]]
        self.assertEqual(pcts, sorted(pcts, reverse=True))

    def test_value_rank_and_krw(self):
        p = self.payload()
        top = p["valueTop"]["items"]
        values = [it["valueUsd"] for it in top]
        self.assertEqual(values, sorted(values, reverse=True))
        self.assertEqual(top[0]["valueKrw"], round(top[0]["valueUsd"] * 1400.0))

    def test_missing_ticker_is_dropped(self):
        p = self.payload()
        self.assertIn("GONE", p["universe"]["missingSample"])
        self.assertNotIn("GONE", [it["symbol"] for it in p["valueTop"]["items"]])

    def test_unmapped_ticker_shows_gita(self):
        p = self.payload()
        row = next(it for it in p["valueTop"]["items"] if it["symbol"] == "T29")
        self.assertEqual((row["sector"], row["name"]), ("기타", "Ticker 29"))
        self.assertIn("T29", p["unmapped"])

    def test_sector_etfs_sorted_with_pct(self):
        p = self.payload()
        items = p["sectorEtfs"]["items"]
        self.assertEqual([(it["symbol"], it["name"]) for it in items], [("SMH", "반도체"), ("XLE", "에너지")])
        self.assertAlmostEqual(items[0]["changePct"], 2.0, places=6)
        self.assertAlmostEqual(items[1]["changePct"], -1.0, places=6)

    def test_no_fx_leaves_krw_empty(self):
        p = us_sectors.build_payload(self.universe, MAPPING, self.bars, self.session, None, datetime(2026, 12, 11, 22, 0, tzinfo=timezone.utc))
        self.assertIsNone(p["valueTop"]["items"][0]["valueKrw"])

    def test_breakdown_order(self):
        items = [{"sector": "A"}, {"sector": "B"}, {"sector": "B"}, {"sector": "C"}, {"sector": "A"}]
        self.assertEqual(us_sectors.sector_breakdown(items), [{"sector": "A", "count": 2}, {"sector": "B", "count": 2}, {"sector": "C", "count": 1}])


class FailureTest(unittest.TestCase):
    def test_data_failure_writes_nothing(self):
        with tempfile.TemporaryDirectory() as tmp:
            code, result = us_sectors.run(Path(tmp), date(2026, 12, 11), datetime(2026, 12, 11, 22, 0, tzinfo=timezone.utc), None, fetch=lambda s, d: {})
            self.assertEqual(code, 1)
            self.assertEqual(result["reason"], "data")
            self.assertEqual(list(Path(tmp).iterdir()), [])

    def test_temp_file_name_is_unique_and_rename_is_atomic(self):
        # v19 수정 2회차: 임시 파일 이름에 pid 와 임의 값을 넣고, 저장은 임시 파일 → 대상 파일 교체(원자적)로 한다.
        universe = us_sectors.load_json(us_sectors.UNIVERSE_FILE)
        session = date(2026, 12, 11)
        symbols = [t["symbol"] for t in universe["tickers"]]
        fake = lambda syms, d: {s: bars(session, 100.0, 101.0, 1_000_000) for s in syms}
        seen: list[str] = []
        original = Path.replace

        def spy(self_, target):
            seen.append(self_.name)
            return original(self_, target)

        with tempfile.TemporaryDirectory() as tmp:
            Path.replace = spy
            try:
                for _ in range(2):
                    code, _result = us_sectors.run(Path(tmp), session, datetime(2026, 12, 11, 22, 0, tzinfo=timezone.utc), None, fetch=fake)
                    self.assertEqual(code, 0)
            finally:
                Path.replace = original
            self.assertEqual(len(seen), 2)
            self.assertNotEqual(seen[0], seen[1])
            for name in seen:
                self.assertIn(f".{__import__('os').getpid()}.", name)
                self.assertTrue(name.startswith(".2026-12-11.json."), name)
            self.assertEqual(sorted(p.name for p in Path(tmp).iterdir()), ["2026-12-11.json"])
        self.assertGreater(len(symbols), 0)

    def test_fetch_all_retries_only_missing(self):
        session = date(2026, 12, 11)
        calls: list[list[str]] = []
        original_download, original_frame = us_sectors.download, us_sectors.bars_from_frame
        try:
            us_sectors.download = lambda syms, s: list(syms)
            def fake_frame(frame, syms):
                calls.append(list(syms))
                ok = syms if len(calls) > 1 else syms[:1]
                return {s: bars(session, 10.0, 11.0, 100.0) for s in ok}
            us_sectors.bars_from_frame = fake_frame
            got = us_sectors.fetch_all(["AAA", "BBB", "CCC"], session, sleep=lambda _s: None)
        finally:
            us_sectors.download, us_sectors.bars_from_frame = original_download, original_frame
        self.assertEqual(calls, [["AAA", "BBB", "CCC"], ["BBB", "CCC"]])
        self.assertEqual(sorted(got), ["AAA", "BBB", "CCC"])

    def test_fx_from_latest_brief(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for day, rate in (("2026-12-10", 1450.1), ("2026-12-11", 1460.2), ("2026-12-20", 1500.0)):
                (root / day).mkdir()
                (root / day / "data.json").write_text(json.dumps({"quotes": [{"id": "KRW", "close": rate}], "fx": {"final": day != "2026-12-11"}}), encoding="utf-8")
            fx = us_sectors.usdkrw_from_briefs(root, date(2026, 12, 15))
            self.assertEqual((fx["rate"], fx["date"], fx["provisional"]), (1460.2, "2026-12-11", True))


# ── v19.1: 일봉 종가가 빈 날은 장중 마지막 봉으로 채운다 ──
def _frame(rows_by_symbol: dict, tz: str | None = "America/New_York"):
    """{티커: [(ISO 시각(뉴욕), 종가, 거래량)]} → yfinance 모양(열 MultiIndex: 티커, 필드) 프레임."""
    import pandas as pd

    parts = {}
    for symbol, rows in rows_by_symbol.items():
        idx = pd.DatetimeIndex([pd.Timestamp(r[0]) for r in rows])
        idx = idx.tz_localize(tz) if tz else idx
        parts[symbol] = pd.DataFrame({"Close": [r[1] for r in rows], "Volume": [r[2] for r in rows]}, index=idx)
    return pd.concat(parts, axis=1)


class IntradayFallbackTest(unittest.TestCase):
    session = date(2026, 12, 14)

    def test_nan_close_with_volume_is_kept_as_none_and_without_volume_dropped(self):
        frame = _frame({"AAA": [("2026-12-11", 10.0, 100.0), ("2026-12-14", float("nan"), 500.0)], "BBB": [("2026-12-11", 20.0, 100.0), ("2026-12-14", float("nan"), 0.0)]})
        got = us_sectors.bars_from_frame(frame, ["AAA", "BBB"])
        self.assertEqual(got["AAA"], [(date(2026, 12, 11), 10.0, 100.0), (date(2026, 12, 14), None, 500.0)])
        self.assertEqual(got["BBB"], [(date(2026, 12, 11), 20.0, 100.0)])

    def test_quote_needs_real_close_and_real_previous_close(self):
        self.assertIsNone(us_sectors.quote_for([(date(2026, 12, 11), 10.0, 1.0), (self.session, None, 500.0)], self.session))
        self.assertIsNone(us_sectors.quote_for([(date(2026, 12, 11), None, 1.0), (self.session, 11.0, 500.0)], self.session))
        q = us_sectors.quote_for([(date(2026, 12, 11), 10.0, 1.0), (self.session, 11.0, 500.0)], self.session)
        self.assertEqual((q["close"], q["prevClose"], q["changePct"]), (11.0, 10.0, 10.0))

    def test_last_regular_bar_close_5m_ignores_premarket_and_after_hours(self):
        frame = _frame({"AAA": [
            ("2026-12-14 09:25", 1.0, 10), ("2026-12-14 09:30", 2.0, 10), ("2026-12-14 15:50", 3.0, 10),
            ("2026-12-14 15:55", 4.0, 10), ("2026-12-14 16:00", 5.0, 10), ("2026-12-14 17:30", 6.0, 10),
            ("2026-12-11 15:55", 9.0, 10), ("2026-12-15 09:30", 7.0, 10),
        ]})
        self.assertEqual(us_sectors.intraday_closes_from_frame(frame, ["AAA"], self.session), {"AAA": 4.0})

    def test_nan_last_bar_uses_previous_valid_bar_and_missing_symbol_is_skipped(self):
        frame = _frame({"AAA": [("2026-12-14 15:50", 3.0, 10), ("2026-12-14 15:55", float("nan"), 0)], "CCC": [("2026-12-11 15:55", 9.0, 10)]})
        self.assertEqual(us_sectors.intraday_closes_from_frame(frame, ["AAA", "BBB", "CCC"], self.session), {"AAA": 3.0})

    def test_hourly_last_bar_and_naive_index(self):
        frame = _frame({"AAA": [("2026-12-14 14:30", 3.0, 10), ("2026-12-14 15:30", 4.5, 10)]}, tz=None)
        self.assertEqual(us_sectors.intraday_closes_from_frame(frame, ["AAA"], self.session, "1h"), {"AAA": 4.5})
        # 간격을 5분으로 보면 15:30 봉은 마감 직전 봉이 아니다
        self.assertEqual(us_sectors.intraday_closes_from_frame(frame, ["AAA"], self.session), {})

    def test_early_close_session_stops_at_1300(self):
        frame = _frame({"AAA": [("2026-11-27 12:55", 3.0, 10), ("2026-11-27 13:00", 4.0, 10), ("2026-11-27 13:05", 5.0, 10)]})
        self.assertEqual(us_sectors.intraday_closes_from_frame(frame, ["AAA"], date(2026, 11, 27)), {"AAA": 3.0})

    def _bars(self, closes: dict):
        out = us_sectors.Bars()
        for symbol, close in closes.items():
            out[symbol] = [(date(2026, 12, 11), 10.0, 100.0), (self.session, close, 500.0)]
        return out

    def test_fill_uses_5m_then_1h_and_drops_tickers_without_intraday(self):
        bars = self._bars({"A5": None, "A1": None, "NONE": None, "OK": 12.0})
        calls = []
        frames = {
            "5m": _frame({"A5": [("2026-12-14 15:55", 11.0, 1)]}),
            "1h": _frame({"A1": [("2026-12-14 15:30", 9.0, 1)]}),
        }

        def downloader(symbols, session, interval):
            calls.append((interval, list(symbols)))
            return frames[interval]

        counts = us_sectors.fill_intraday_closes(bars, ["A5", "A1", "NONE", "OK"], self.session, downloader)
        self.assertEqual(calls, [("5m", ["A5", "A1", "NONE"]), ("1h", ["A1", "NONE"])])
        self.assertEqual(counts, {"empty": 3, "5m": 1, "1h": 1, "dropped": 1, "stale": 0})
        self.assertEqual(bars.intraday, {"A5", "A1"})
        self.assertEqual(bars["A5"][1][1], 11.0)
        self.assertEqual(bars["A1"][1][1], 9.0)
        self.assertIsNone(bars["NONE"][1][1])
        self.assertEqual(bars["OK"][1][1], 12.0)  # 일봉 종가가 있으면 그대로
        # 직전 종가는 일봉의 진짜 종가, 등락률은 그걸로 계산
        q = us_sectors.quote_for(bars["A5"], self.session)
        self.assertEqual((q["prevClose"], q["close"], q["changePct"]), (10.0, 11.0, 10.0))
        self.assertIsNone(us_sectors.quote_for(bars["NONE"], self.session))
        self.assertEqual(us_sectors.quote_for(bars["OK"], self.session)["changePct"], 20.0)

    def test_no_intraday_download_when_all_closes_exist(self):
        bars = self._bars({"A": 11.0})
        us_sectors.fill_intraday_closes(bars, ["A"], self.session, lambda *a: self.fail("받으면 안 된다"))
        self.assertEqual(bars.intraday, set())

    def test_intraday_download_error_keeps_going(self):
        bars = self._bars({"A": None})

        def boom(symbols, session, interval):
            raise RuntimeError("429")

        counts = us_sectors.fill_intraday_closes(bars, ["A"], self.session, boom)
        self.assertEqual((counts["empty"], counts["dropped"]), (1, 1))

    def test_fetch_all_does_not_retry_tickers_whose_bar_exists_with_empty_close(self):
        symbols = ["NANC", "GONE", "FINE"]
        downloads: list[list[str]] = []
        original = (us_sectors.download, us_sectors.bars_from_frame)
        daily = {
            "NANC": [(date(2026, 12, 11), 10.0, 100.0), (self.session, None, 500.0)],
            "FINE": [(date(2026, 12, 11), 10.0, 100.0), (self.session, 10.5, 500.0)],
        }
        try:
            us_sectors.download = lambda syms, s: downloads.append(list(syms)) or list(syms)
            us_sectors.bars_from_frame = lambda frame, syms: {s: list(daily[s]) for s in syms if s in daily}
            bars = us_sectors.fetch_all(symbols, self.session, sleep=lambda _s: None, intraday=lambda syms, s, iv: _frame({"NANC": [("2026-12-14 15:55", 10.2, 1)]}))
        finally:
            us_sectors.download, us_sectors.bars_from_frame = original
        self.assertEqual(downloads, [symbols, ["GONE"], ["GONE"]])  # 종가만 빈 NANC 는 다시 받지 않는다
        self.assertEqual(bars.intraday, {"NANC"})

    def test_run_saves_with_intraday_marks_and_note_count(self):
        universe = us_sectors.load_json(us_sectors.UNIVERSE_FILE)
        symbols = [t["symbol"] for t in universe["tickers"]]

        def fake(syms, session):
            out = us_sectors.Bars({s: [(date(2026, 12, 11), 100.0, 1_000_000.0), (session, 101.0 if i % 2 else None, 1_000_000.0)] for i, s in enumerate(syms)})
            for i, s in enumerate(syms):
                if i % 2 == 0 and i % 4 != 0:  # 일부만 장중으로 채워짐
                    out[s][1] = (session, 102.0, 1_000_000.0)
                    out.intraday.add(s)
            return out

        with tempfile.TemporaryDirectory() as tmp:
            code, result = us_sectors.run(Path(tmp), date(2026, 12, 14), datetime(2026, 12, 14, 22, 0, tzinfo=timezone.utc), None, fetch=fake)
            self.assertEqual(code, 0)
            self.assertGreater(result["intradayClose"], 0)
            payload = json.loads((Path(tmp) / "2026-12-14.json").read_text(encoding="utf-8"))
            self.assertEqual(payload["universe"]["intradayClose"], result["intradayClose"])
            marked = [r for block in ("valueTop", "gainers") for r in payload[block]["items"] if r.get("closeSource")]
            self.assertTrue(all(r["closeSource"] == "intraday" and r["close"] == 102.0 and r["prevClose"] == 100.0 and r["changePct"] == 2.0 for r in marked))
            self.assertTrue(all("closeSource" not in r for block in ("valueTop", "gainers") for r in payload[block]["items"] if r["close"] == 101.0))

    def test_minimum_coverage_still_applies_after_fill(self):
        symbols_total = len(us_sectors.load_json(us_sectors.UNIVERSE_FILE)["tickers"])

        def fake(syms, session):
            out = us_sectors.Bars({s: [(date(2026, 12, 11), 100.0, 1.0e6), (session, None, 1.0e6)] for s in syms})
            for s in syms[: symbols_total // 2 - 1]:  # 절반보다 1개 적게 채움
                out[s][1] = (session, 101.0, 1.0e6)
                out.intraday.add(s)
            return out

        with tempfile.TemporaryDirectory() as tmp:
            code, result = us_sectors.run(Path(tmp), date(2026, 12, 14), datetime(2026, 12, 14, 22, 0, tzinfo=timezone.utc), None, fetch=fake)
            self.assertEqual((code, result["reason"]), (1, "data"))
            self.assertEqual(list(Path(tmp).iterdir()), [])

    # ── 오래된 장중 봉은 쓰지 않는다(조기 폐장일 포함) ──
    def test_regular_day_boundary_1550_is_kept_and_1545_is_stale(self):
        frame = _frame({
            "B1550": [("2026-12-11 15:45", 1.0, 1), ("2026-12-11 15:50", 10.0, 1)],
            "B1555": [("2026-12-11 15:55", 11.0, 1)],
            "S1545": [("2026-12-11 15:40", 1.0, 1), ("2026-12-11 15:45", 12.0, 1)],
            "S1200": [("2026-12-11 12:00", 13.0, 1)],
        })
        stale: set[str] = set()
        got = us_sectors.intraday_closes_from_frame(frame, ["B1550", "B1555", "S1545", "S1200"], date(2026, 12, 11), "5m", stale)
        self.assertEqual(got, {"B1550": 10.0, "B1555": 11.0})
        self.assertEqual(stale, {"S1545", "S1200"})
        self.assertEqual(us_sectors.fresh_from(date(2026, 12, 11), "5m"), time(15, 50))

    def test_early_close_boundary_1250_is_kept_and_1245_is_stale(self):
        early = date(2026, 11, 27)
        frame = _frame({
            "B1250": [("2026-11-27 12:50", 10.0, 1)],
            "B1255": [("2026-11-27 12:55", 11.0, 1)],
            "S1245": [("2026-11-27 12:40", 1.0, 1), ("2026-11-27 12:45", 12.0, 1)],
            "LATE": [("2026-11-27 12:55", 5.0, 1), ("2026-11-27 13:00", 6.0, 1)],  # 13:00 이후 봉은 정규장이 아님
        })
        stale: set[str] = set()
        got = us_sectors.intraday_closes_from_frame(frame, ["B1250", "B1255", "S1245", "LATE"], early, "5m", stale)
        self.assertEqual(got, {"B1250": 10.0, "B1255": 11.0, "LATE": 5.0})
        self.assertEqual(stale, {"S1245"})
        self.assertEqual(us_sectors.fresh_from(early, "5m"), time(12, 50))
        # 같은 12:45 봉이라도 보통 날이면 오래된 봉
        self.assertEqual(us_sectors.fresh_from(date(2026, 12, 24), "5m"), time(12, 50))

    def test_hourly_freshness_regular_and_early_close(self):
        reg = _frame({"OK": [("2026-12-11 15:30", 1.0, 1)], "OLD": [("2026-12-11 14:30", 2.0, 1)]})
        stale: set[str] = set()
        self.assertEqual(us_sectors.intraday_closes_from_frame(reg, ["OK", "OLD"], date(2026, 12, 11), "1h", stale), {"OK": 1.0})
        self.assertEqual(stale, {"OLD"})
        early = _frame({"OK": [("2026-11-27 12:30", 1.0, 1)], "OLD": [("2026-11-27 11:30", 2.0, 1)]})
        self.assertEqual(us_sectors.intraday_closes_from_frame(early, ["OK", "OLD"], date(2026, 11, 27), "1h"), {"OK": 1.0})

    def test_fill_drops_stale_tickers_and_does_not_refill_them_from_hourly(self):
        early = date(2026, 11, 27)
        bars = us_sectors.Bars()
        for symbol in ("FRESH", "STALE", "NONE"):
            bars[symbol] = [(date(2026, 11, 25), 10.0, 100.0), (early, None, 500.0)]
        calls = []
        frames = {
            "5m": _frame({"FRESH": [("2026-11-27 12:55", 11.0, 1)], "STALE": [("2026-11-27 12:45", 14.0, 1)]}),
            "1h": _frame({"STALE": [("2026-11-27 12:30", 13.9, 1)]}),
        }

        def downloader(symbols, session, interval):
            calls.append((interval, list(symbols)))
            return frames[interval]

        counts = us_sectors.fill_intraday_closes(bars, ["FRESH", "STALE", "NONE"], early, downloader)
        self.assertEqual(calls, [("5m", ["FRESH", "STALE", "NONE"]), ("1h", ["NONE"])])
        self.assertEqual(counts, {"empty": 3, "5m": 1, "1h": 0, "dropped": 2, "stale": 1})
        self.assertEqual(bars.intraday, {"FRESH"})
        self.assertIsNone(bars["STALE"][1][1])
        self.assertIsNone(bars["NONE"][1][1])
        self.assertIsNotNone(us_sectors.quote_for(bars["FRESH"], early))
        self.assertIsNone(us_sectors.quote_for(bars["STALE"], early))


if __name__ == "__main__":
    unittest.main()
