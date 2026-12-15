"""미국장 주도섹터(us_sectors.py) 테스트. 네트워크 없이 가짜 일봉으로 돈다."""

from __future__ import annotations

import json
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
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


if __name__ == "__main__":
    unittest.main()
