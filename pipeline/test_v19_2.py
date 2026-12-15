"""v19.2 QA 수정: KRX 정규장 종가 기준, 소스 최신성, 추세 판정, 헤드라인 날짜 분리."""

import contextlib
import io
import json
import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta
from pathlib import Path
from unittest import mock
from zoneinfo import ZoneInfo

import generate
import naver_prices as np_
import technical as ta
import verify_close as vc

KST = ZoneInfo("Asia/Seoul")


def minute(day: str, hhmm: str, price: float, volume: float) -> dict:
    return {"localDateTime": f"{day}{hhmm}00", "currentPrice": price, "openPrice": price, "highPrice": price, "lowPrice": price, "accumulatedTradingVolume": volume}


# 2026-12-15 삼성전자 실제 분봉(네이버): 15:30 동시호가 171,700, 이후 시간외·NXT 체결이 172,800 까지 올라감.
SAMSUNG_1215 = [
    minute("20261215", "1529", 171700, 120000),
    minute("20261215", "1530", 171700, 2632183),
    minute("20261215", "1540", 171700, 2304),
    minute("20261215", "1600", 172300, 4564),
    minute("20261215", "1630", 172800, 313),
    minute("20261215", "1708", 172800, 211),
]


class KrxCloseParseTests(unittest.TestCase):
    def test_regular_day_uses_1530_auction_bar_not_after_hours(self):
        self.assertEqual(np_.parse_krx_closes(SAMSUNG_1215), {date(2026, 12, 15): 171700.0})

    def test_late_close_day_uses_1630_auction_bar(self):
        rows = [minute("20261119", "1530", 100.0, 80000), minute("20261119", "1630", 103.0, 2000000)]
        self.assertEqual(np_.parse_krx_closes(rows), {date(2026, 11, 19): 103.0})

    def test_missing_1530_bar_leaves_the_day_empty(self):
        rows = [minute("20261215", "1630", 172800, 313)]
        self.assertEqual(np_.parse_krx_closes(rows), {})

    def test_bad_rows_and_non_list_are_ignored(self):
        rows = [{"localDateTime": "x"}, {"currentPrice": 1}, minute("20261215", "1530", 0, 5), minute("20261214", "1530", 175500, 1686949)]
        self.assertEqual(np_.parse_krx_closes(rows), {date(2026, 12, 14): 175500.0})
        self.assertEqual(np_.parse_krx_closes({"error": 1}), {})

    def test_fetch_is_cached_per_process(self):
        np_._KRX_CACHE.clear()
        calls = []

        class Resp:
            def raise_for_status(self):
                pass

            def json(self):
                return SAMSUNG_1215

        def fake_get(url, params=None, headers=None, timeout=None):
            calls.append((url, params))
            return Resp()

        with mock.patch.object(np_.requests, "get", fake_get):
            first = np_.fetch_krx_closes("005930", date(2026, 12, 15))
            second = np_.fetch_krx_closes("005930", date(2026, 12, 15))
        np_._KRX_CACHE.clear()
        self.assertEqual(first, {date(2026, 12, 15): 171700.0})
        self.assertIs(first, second)
        self.assertEqual(len(calls), 1)
        self.assertTrue(calls[0][0].endswith("/005930/minute"))
        self.assertEqual(calls[0][1]["endDateTime"], "202612152000")

    def test_empty_minute_payload_raises(self):
        np_._KRX_CACHE.clear()

        class Resp:
            def raise_for_status(self):
                pass

            def json(self):
                return []

        with mock.patch.object(np_.requests, "get", lambda *a, **k: Resp()):
            with self.assertRaises(RuntimeError):
                np_.fetch_krx_closes("005930", date(2026, 12, 15))
        np_._KRX_CACHE.clear()


class KrxCloseApplyTests(unittest.TestCase):
    DAILY = [(date(2026, 12, 11), 179500.0), (date(2026, 12, 14), 175200.0), (date(2026, 12, 15), 172900.0)]
    KRX = {date(2026, 12, 11): 175900.0, date(2026, 12, 14): 175500.0, date(2026, 12, 15): 171700.0}

    def test_replaces_daily_close_with_krx_close_and_reports(self):
        bars, diffs = np_.apply_krx_closes(self.DAILY, self.KRX, date(2026, 12, 15))
        self.assertEqual([close for _, close in bars], [175900.0, 175500.0, 171700.0])
        self.assertEqual(diffs[-1], {"date": "2026-12-15", "daily": 172900.0, "krx": 171700.0})

    def test_change_pct_uses_krx_on_both_ends(self):
        bars, _ = np_.apply_krx_closes(self.DAILY, self.KRX, date(2026, 12, 15))
        current, previous, history = generate.bars_asof(bars, date(2026, 12, 15))
        spec = next(a for a in generate.ASSETS if a["id"] == "005930")
        quote = generate.present_quote(spec, current, previous, history)
        self.assertEqual((quote["close"], quote["prevClose"]), (171700.0, 175500.0))
        self.assertEqual(quote["changePct"], -2.17)

    def test_needs_target_and_previous_bar_or_leaves_daily_values(self):
        no_prev = {date(2026, 12, 15): 171700.0}
        bars, diffs = np_.apply_krx_closes(self.DAILY, no_prev, date(2026, 12, 15))
        self.assertEqual(bars, self.DAILY)
        self.assertEqual(diffs, [])
        self.assertFalse(np_.krx_applicable(self.DAILY, no_prev, date(2026, 12, 15)))
        self.assertFalse(np_.krx_applicable(self.DAILY, self.KRX, date(2026, 12, 16)))
        self.assertTrue(np_.krx_applicable(self.DAILY, self.KRX, date(2026, 12, 15)))

    def test_far_apart_values_are_not_replaced(self):
        bars, diffs = np_.apply_krx_closes([(date(2026, 12, 14), 100.0), (date(2026, 12, 15), 100.0)], {date(2026, 12, 14): 100.0, date(2026, 12, 15): 120.0}, date(2026, 12, 15))
        self.assertEqual([close for _, close in bars], [100.0, 100.0])
        self.assertEqual(diffs, [])

    def test_ohlc_rows_widen_high_low(self):
        rows = [{"date": date(2026, 12, 15), "open": 174500.0, "high": 176400.0, "low": 171800.0, "close": 172900.0}]
        out = np_.apply_krx_closes_ohlc(rows, {date(2026, 12, 15): 171700.0})
        self.assertEqual((out[0]["close"], out[0]["low"], out[0]["high"]), (171700.0, 171700.0, 176400.0))
        self.assertEqual(rows[0]["close"], 172900.0)

    def test_generate_use_krx_close_marks_basis_and_falls_back(self):
        spec = next(a for a in generate.ASSETS if a["id"] == "005930")
        generate.PRICE_SOURCE["krxCloses"] = []
        with mock.patch.object(np_, "fetch_krx_closes", return_value=self.KRX):
            bars, applied = generate.use_krx_close(spec, "005930", self.DAILY, date(2026, 12, 15), date(2026, 12, 15))
        self.assertTrue(applied)
        self.assertEqual(bars[-1], (date(2026, 12, 15), 171700.0))
        self.assertEqual({item["date"] for item in generate.PRICE_SOURCE["krxCloses"]}, {"2026-12-11", "2026-12-14", "2026-12-15"})
        with mock.patch.object(np_, "fetch_krx_closes", side_effect=RuntimeError("down")):
            bars, applied = generate.use_krx_close(spec, "005930", self.DAILY, date(2026, 12, 15), date(2026, 12, 15))
        self.assertFalse(applied)
        self.assertEqual(bars, self.DAILY)
        generate.PRICE_SOURCE["krxCloses"] = []

    def test_verify_close_compares_krx_basis_brief_with_krx_closes(self):
        quotes = [{"id": "005930", "ticker": "005930.KS", "close": 171700.0, "prevClose": 175500.0}]
        brief = {"quotes": quotes, "hashtags": [], "priceBasis": "한국 종목: KRX 정규장 종가(15:30 마감 체결가). "}
        daily = [(date(2026, 12, 11), 179500.0), (date(2026, 12, 14), 175200.0), (date(2026, 12, 15), 172900.0)]

        def run(closes, basis_brief):
            with tempfile.TemporaryDirectory() as tmp:
                folder = Path(tmp) / "2026-12-15"
                folder.mkdir()
                (folder / "data.json").write_text(json.dumps(basis_brief), encoding="utf-8")
                out = io.StringIO()
                with mock.patch.object(sys, "argv", ["verify_close.py", "--out", tmp, "--date", "2026-12-15"]), \
                        mock.patch.object(np_, "fetch_naver_bars", return_value=daily), \
                        mock.patch.object(np_, "fetch_krx_closes", return_value=closes), \
                        contextlib.redirect_stdout(out):
                    vc.main()
                return json.loads(out.getvalue().strip().splitlines()[-1])

        ok = run(KrxCloseApplyTests.KRX, brief)
        self.assertEqual((ok["mismatches"], ok["checked"]), ([], ["005930"]))
        # 분봉 보관 범위를 지난 날은 대조할 수 없어 건너뛴다(일봉 종가와 비교해 헛재생성하지 않는다)
        old = run({date(2026, 12, 1): 190000.0}, brief)
        self.assertEqual((old["mismatches"], old["checked"]), ([], []))
        # 예전(네이버 일봉 기준) 브리프는 그대로 일봉과 대조한다
        legacy = dict(brief, priceBasis="한국 종목: 네이버 금융(KRX 체결 종가). ")
        flagged = run(KrxCloseApplyTests.KRX, legacy)
        self.assertEqual(len(flagged["mismatches"]), 1)


def trading_bars(end: date, count: int, start_close: float = 100.0, step: float = 0.1, market: str = "KR") -> list[ta.Bar]:
    days: list[date] = []
    day = end
    while len(days) < count:
        if ta._trading_day(market, day):
            days.append(day)
        day -= timedelta(days=1)
    days.reverse()
    out = []
    for i, d in enumerate(days):
        close = start_close + i * step
        out.append(ta.Bar(d, close, close + 1, close - 1, close, 1000.0))
    return out


class TechnicalCloseTests(unittest.TestCase):
    def test_ta_close_equals_krx_close_used_by_headline(self):
        spec = ta.TICKER_BY_ID["005930"]
        bars = trading_bars(date(2026, 12, 15), 220, start_close=170000.0, step=10.0)
        bars[-1] = ta.Bar(bars[-1].day, 172000.0, 176400.0, 169400.0, 172900.0, 20422218.0)
        krx = {bars[-3].day: bars[-3].close, bars[-2].day: bars[-2].close, bars[-1].day: 171700.0}
        out, changed = ta.apply_krx_closes(spec, bars, date(2026, 12, 15), closes=krx)
        self.assertEqual(changed, 1)
        self.assertEqual(out[-1].close, 171700.0)
        self.assertEqual(out[-1].low, 169400.0)
        self.assertEqual(out[-2], bars[-2])
        row = ta.analyze_bars(spec, out)
        self.assertEqual(row["closeText"], "171,700원")

    def test_low_is_widened_when_krx_close_is_outside_range(self):
        spec = ta.TICKER_BY_ID["005930"]
        bars = trading_bars(date(2026, 12, 15), 220, start_close=170000.0, step=10.0)
        last = bars[-1]
        bars[-1] = ta.Bar(last.day, last.close, last.close + 100, last.close - 100, last.close, 1.0)
        krx = {bars[-2].day: bars[-2].close, bars[-1].day: last.close - 300}
        out, changed = ta.apply_krx_closes(spec, bars, date(2026, 12, 15), closes=krx)
        self.assertEqual(changed, 1)
        self.assertEqual(out[-1].close, last.close - 300)
        self.assertEqual(out[-1].low, last.close - 300)

    def test_indexes_us_and_missing_prev_are_left_alone(self):
        bars = trading_bars(date(2026, 12, 15), 80, start_close=170000.0, step=10.0)
        krx = {bars[-1].day: bars[-1].close - 500}
        self.assertEqual(ta.apply_krx_closes(ta.TICKER_BY_ID["KS11"], bars, date(2026, 12, 15), closes=krx), (bars, 0))
        self.assertEqual(ta.apply_krx_closes(ta.TICKER_BY_ID["NVDA"], bars, date(2026, 12, 15), closes=krx), (bars, 0))
        self.assertEqual(ta.apply_krx_closes(ta.TICKER_BY_ID["005930"], bars, date(2026, 12, 15), closes=krx), (bars, 0))

    def test_minute_fetch_failure_keeps_daily_bars(self):
        bars = trading_bars(date(2026, 12, 15), 80, start_close=170000.0, step=10.0)
        with mock.patch.object(np_, "fetch_krx_closes", side_effect=RuntimeError("down")):
            self.assertEqual(ta.apply_krx_closes(ta.TICKER_BY_ID["005930"], bars, date(2026, 12, 15)), (bars, 0))


class FreshSourceTests(unittest.TestCase):
    NOW = datetime(2026, 12, 15, 9, 30, tzinfo=KST)

    def test_select_bars_prefers_the_source_with_the_newest_last_bar(self):
        stale = trading_bars(date(2026, 12, 11), 260)
        fresh = trading_bars(date(2026, 12, 14), 260)
        picked = ta.select_bars([("yfinance", stale, False), ("naver", fresh, False)])
        self.assertEqual(picked[0], "naver")
        # 같은 날이면 우선순위가 앞선 소스
        same = ta.select_bars([("yfinance", fresh, False), ("naver", list(fresh), False)])
        self.assertEqual(same[0], "yfinance")
        # 200봉 이상 후보가 있으면 더 최신이어도 60봉짜리는 고르지 않는다
        short_fresh = trading_bars(date(2026, 12, 14), 100)
        self.assertEqual(ta.select_bars([("yfinance", stale, False), ("naver", short_fresh, False)])[0], "yfinance")

    def test_expected_last_session_skips_weekend_and_holiday(self):
        self.assertEqual(ta.expected_last_session("KR", date(2026, 12, 14), self.NOW), date(2026, 12, 14))
        self.assertEqual(ta.expected_last_session("KR", date(2026, 12, 13), self.NOW), date(2026, 12, 11))
        self.assertEqual(ta.expected_last_session("US", date(2026, 12, 14), self.NOW), date(2026, 12, 11))

    def test_kospi_with_stale_yahoo_falls_through_to_naver(self):
        """12/14 브리프: 야후 ^KS11 이 12/14 종가를 비워 12/11 에서 끝났다. 네이버 지수 일봉에는 12/14 가 있다."""
        spec = ta.TICKER_BY_ID["KS11"]
        stale = trading_bars(date(2026, 12, 11), 300)
        fresh = trading_bars(date(2026, 12, 14), 300)
        calls = []

        def fake_pykrx(*a, **k):
            calls.append("pykrx")
            raise RuntimeError("login")

        def fake_yf(*a, **k):
            calls.append("yfinance")
            return stale

        def fake_naver(*a, **k):
            calls.append("naver")
            return fresh

        with mock.patch.object(ta, "fetch_pykrx", fake_pykrx), mock.patch.object(ta, "fetch_yfinance", fake_yf), mock.patch.object(ta, "fetch_naver", fake_naver):
            bars, source, _, krx_close = ta.fetch_bars(spec, date(2026, 12, 14), self.NOW)
        self.assertFalse(krx_close)
        self.assertEqual(calls, ["pykrx", "yfinance", "naver"])
        self.assertEqual((source, bars[-1].day), ("naver", date(2026, 12, 14)))

    def test_fresh_first_source_stops_early(self):
        spec = ta.TICKER_BY_ID["NVDA"]
        fresh = trading_bars(date(2026, 12, 11), 300, market="US")
        with mock.patch.object(ta, "fetch_yfinance", return_value=fresh):
            bars, source, _, _krx = ta.fetch_bars(spec, date(2026, 12, 14), self.NOW)
        self.assertEqual((source, bars[-1].day), ("yfinance", date(2026, 12, 11)))

    def test_fetch_bars_applies_krx_close_for_stock(self):
        spec = ta.TICKER_BY_ID["005930"]
        bars = trading_bars(date(2026, 12, 15), 300, start_close=170000.0, step=10.0)
        bars[-1] = ta.Bar(bars[-1].day, 172000.0, 176400.0, 169400.0, 172900.0, 20422218.0)
        krx = {bars[-2].day: bars[-2].close, bars[-1].day: 171700.0}
        now = datetime(2026, 12, 15, 17, 0, tzinfo=KST)
        with mock.patch.object(ta, "fetch_pykrx", return_value=(bars, True)), mock.patch.object(np_, "fetch_krx_closes", return_value=krx):
            out, source, adjusted, krx_close = ta.fetch_bars(spec, date(2026, 12, 15), now)
            self.assertTrue(krx_close)
        self.assertEqual((source, adjusted, out[-1].close), ("pykrx", True, 171700.0))


class TrendJudgementTests(unittest.TestCase):
    def test_close_below_every_ma_is_down_even_when_stack_is_mixed(self):
        sides = {"20": "아래", "60": "아래", "120": "아래", "200": "아래"}
        self.assertEqual(ta.trend_of("혼조", "아래", sides), "down")
        self.assertEqual(ta.trend_of("정배열", "아래", sides), "down")
        self.assertEqual(ta.trend_of("역배열", "아래", sides), "down")

    def test_close_above_every_ma_is_up_even_when_stack_is_mixed(self):
        sides = {"20": "위", "60": "위", "120": "위", "200": "위"}
        self.assertEqual(ta.trend_of("혼조", "위", sides), "up")
        self.assertEqual(ta.trend_of("역배열", "위", sides), "up")

    def test_split_or_tied_or_single_ma_stays_sideways(self):
        self.assertEqual(ta.trend_of("혼조", "위", {"20": "위", "60": "아래", "120": "아래", "200": "아래"}), "sideways")
        self.assertEqual(ta.trend_of("혼조", "아래", {"20": "아래", "60": "같음", "120": "아래", "200": "아래"}), "sideways")
        self.assertEqual(ta.trend_of("혼조", "아래", {"20": "아래"}), "sideways")
        self.assertEqual(ta.trend_of("혼조", None, {}), "sideways")
        # 기존 호출(sides 없음)은 그대로
        self.assertEqual(ta.trend_of("혼조", "아래"), "sideways")

    def test_sp500_like_series_is_not_sideways_while_every_signal_is_bearish(self):
        """12/14 브리핑 S&P 500: 종가가 20·60·120·200일선 모두 아래, RSI 36.7, MACD 히스토그램 음수, %b 0.15 → '횡보 · 일치'였다."""
        closes = [100.0]
        for count, step in ((110, 0.4), (60, -0.6), (20, 0.5), (20, -1.0)):  # 상승 → 하락 → 반등 → 다시 하락
            for _ in range(count):
                closes.append(closes[-1] + step)
        bars = []
        day = date(2025, 1, 6)
        for close in closes:
            bars.append(ta.Bar(day, close, close + 0.5, close - 0.5, close, 100.0))
            day += timedelta(days=1)
        row = ta.analyze_bars(ta.TICKER_BY_ID["GSPC"], bars)
        self.assertEqual(set(row["closeVsMa"].values()), {"아래"})
        self.assertEqual(row["stack"], "혼조")
        self.assertEqual(row["trend"], "down")
        self.assertEqual(row["trendLabel"], "하락")
        self.assertIn("하락으로 봅니다", row["text"])
        self.assertEqual(row["alignment"], "match")


class HeadlineDateTests(unittest.TestCase):
    def row(self, market="US", name="S&P 500", as_of="2026-12-11"):
        return {"name": name, "market": market, "asOf": as_of}

    def test_us_cross_splits_cross_date_and_close_date(self):
        text = ta.headline(self.row(), {"kind": "ma_cross", "date": "2026-12-07", "pair": "60/120", "direction": "dead"})
        self.assertTrue(text.startswith("S&P 500 12월 7일 60/120 데드크로스(미국 12/11 종가 기준)."), text)
        self.assertNotIn("(미국 12월 7일 종가)", text)
        self.assertIn("아래로 지나갔습니다", text)

    def test_kr_cross_and_macd_cross_show_close_basis(self):
        gold = ta.headline(self.row("KR", "삼성전자", "2026-12-14"), {"kind": "ma_cross", "date": "2026-12-10", "pair": "20/60", "direction": "golden"})
        self.assertIn("삼성전자 12월 10일 20/60 골든크로스(12/14 종가 기준)", gold)
        macd = ta.headline(self.row(), {"kind": "macd_cross", "date": "2026-12-10", "direction": "dead"})
        self.assertEqual(macd, "S&P 500 12월 10일 MACD가 신호선을 아래로 돌파했습니다(미국 12/11 종가 기준).")

    def test_signals_about_the_close_itself_keep_the_close_date(self):
        rsi = ta.headline(self.row(), {"kind": "rsi_extreme", "date": "2026-12-11", "rsi": 72.0})
        self.assertTrue(rsi.startswith("S&P 500(미국 12월 11일 종가) RSI 72.0로 과매수입니다"), rsi)
        volume = ta.headline(self.row("KR", "코스피", "2026-12-14"), {"kind": "volume_surge", "date": "2026-12-14", "ratio": 1.8})
        self.assertEqual(volume, "코스피 12월 14일 거래량이 20일 평균의 1.80배입니다.")

    def test_same_day_signal_keeps_the_original_wording(self):
        us = ta.headline(self.row(), {"kind": "ma_cross", "date": "2026-12-11", "pair": "20/60", "direction": "golden"})
        self.assertTrue(us.startswith("S&P 500(미국 12월 11일 종가) 20/60 골든크로스."), us)
        kr = ta.headline(self.row("KR", "삼성전자", "2026-12-15"), {"kind": "macd_cross", "date": "2026-12-15", "direction": "dead"})
        self.assertEqual(kr, "삼성전자 12월 15일 MACD가 신호선을 아래로 돌파했습니다.")

    def test_missing_as_of_does_not_crash(self):
        text = ta.headline({"name": "코스피", "market": "KR"}, {"kind": "ma_cross", "date": "2026-12-08", "pair": "20/60", "direction": "golden"})
        self.assertIn("골든크로스", text)


class RequirementsTests(unittest.TestCase):
    """requirements.txt 의 핀이 Railway 이미지에 깔리는 버전이다(Dockerfile 은 pip install -r 만 한다). pandas 는 pykrx 가 <3 을 요구한다."""

    def pins(self) -> dict[str, str]:
        path = Path(__file__).with_name("requirements.txt")
        out = {}
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.split("#", 1)[0].strip()
            if line:
                name, _, version = line.partition("==")
                self.assertTrue(version, f"{line}: 버전을 == 로 고정해야 합니다")
                out[name.strip().lower()] = version.strip()
        return out

    def test_every_requirement_is_pinned_and_pandas_is_2_3_3(self):
        pins = self.pins()
        self.assertEqual(pins["pandas"], "2.3.3")
        self.assertEqual(pins["pykrx"], "1.2.10")
        self.assertTrue(pins["numpy"].startswith("2."))

    def test_installed_versions_match_pins_when_present(self):
        from importlib import metadata

        for name, version in self.pins().items():
            try:
                installed = metadata.version(name)
            except metadata.PackageNotFoundError:
                continue
            self.assertEqual(installed, version, f"{name}: 설치 {installed} ≠ requirements {version}")


def _stock_bars() -> list[ta.Bar]:
    bars = trading_bars(date(2026, 12, 15), 300, start_close=170000.0, step=10.0)
    bars[-1] = ta.Bar(bars[-1].day, 172000.0, 176400.0, 169400.0, 172900.0, 20422218.0)
    return bars


class KrxLabelTests(unittest.TestCase):
    NOW = datetime(2026, 12, 15, 17, 0, tzinfo=KST)

    def report(self, krx: dict) -> dict:
        bars = _stock_bars()

        def fake_pykrx(spec, start, end):
            return (bars, True) if spec["id"] == "005930" else (trading_bars(date(2026, 12, 15), 300), False)

        def fake_yf(spec, start, end):
            if spec["market"] == "KR":
                return trading_bars(date(2026, 12, 15), 300)
            return trading_bars(date(2026, 12, 12), 300, market="US")

        with mock.patch.object(ta, "fetch_pykrx", fake_pykrx), \
                mock.patch.object(ta, "fetch_yfinance", fake_yf), \
                mock.patch.object(ta, "fetch_naver", fake_yf), \
                mock.patch.object(np_, "fetch_krx_closes", side_effect=lambda code, end, *a, **k: krx.get(code, {})):
            return ta.build_for_brief(date(2026, 12, 15), now=self.NOW)

    def test_label_flag_is_set_only_when_a_bar_was_changed(self):
        bars = _stock_bars()
        krx = {bars[-2].day: bars[-2].close, bars[-1].day: 171700.0}
        report = self.report({"005930": krx})
        samsung = next(t for t in report["tickers"] if t["id"] == "005930")
        self.assertEqual((samsung["source"], samsung["adjusted"], samsung["krxClose"]), ("pykrx", True, True))
        self.assertEqual(samsung["closeText"], "171,700원")

    def test_no_flag_when_values_already_equal_or_not_applicable(self):
        bars = _stock_bars()
        same = {bars[-2].day: bars[-2].close, bars[-1].day: bars[-1].close}
        samsung = next(t for t in self.report({"005930": same})["tickers"] if t["id"] == "005930")
        self.assertFalse(samsung["krxClose"])
        missing = next(t for t in self.report({})["tickers"] if t["id"] == "005930")
        self.assertFalse(missing["krxClose"])
        for ticker in self.report({})["tickers"]:
            if ticker["id"] != "005930":
                self.assertFalse(ticker.get("krxClose", False), ticker["id"])

    def test_public_row_defaults_to_false(self):
        row = ta.analyze_bars(ta.TICKER_BY_ID["NVDA"], trading_bars(date(2026, 12, 12), 300, market="US"))
        self.assertFalse(ta.to_public(row, "yfinance", False)["krxClose"])


class PriceBasisWordingTests(unittest.TestCase):
    def basis(self, applied: dict, krx: bool, partial: bool, naver: bool = True) -> str:
        saved = dict(generate.PRICE_SOURCE)
        try:
            generate.PRICE_SOURCE.update({"naver": naver, "krx": krx, "krxPartial": partial, "krxApplied": applied, "fxNaver": False})
            return generate.kr_price_basis_text()
        finally:
            generate.PRICE_SOURCE.clear()
            generate.PRICE_SOURCE.update(saved)

    def test_all_applied_uses_full_wording(self):
        self.assertEqual(self.basis({"005930": True, "000660": True}, True, False), generate.KRX_BASIS_ALL)

    def test_none_applied_uses_old_wording(self):
        self.assertEqual(self.basis({"005930": False, "000660": False}, False, False), generate.KRX_BASIS_NONE)

    def test_partial_names_each_ticker_with_correct_particle(self):
        text = self.basis({"005930": True, "000660": False}, False, True)
        self.assertIn("삼성전자는 KRX 정규장 종가", text)
        self.assertIn("SK하이닉스는 네이버 금융 일봉 종가", text)
        text = self.basis({"005930": False, "000660": True}, False, True)
        self.assertIn("SK하이닉스는 KRX 정규장 종가", text)
        self.assertIn("삼성전자는 네이버 금융 일봉 종가", text)
        self.assertIn("KRX 정규장", text)  # verify_close 가 이 문구로 KRX 기준 브리프를 알아본다

    def test_topic_particle(self):
        self.assertEqual(generate._topic("삼성전자"), "는")
        self.assertEqual(generate._topic("SK하이닉스"), "는")
        self.assertEqual(generate._topic("코스피"), "는")
        self.assertEqual(generate._topic("코스닥"), "은")


if __name__ == "__main__":
    unittest.main()
