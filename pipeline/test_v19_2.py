"""v19.2 QA 수정: 네이버 일봉 한 번 읽기(스냅샷) 공유, 재확인 일관성, 소스 최신성, 추세 판정, 헤드라인 날짜 분리, 조사."""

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
            bars, source, _ = ta.fetch_bars(spec, date(2026, 12, 14), self.NOW)
        self.assertEqual(calls, ["pykrx", "yfinance", "naver"])
        self.assertEqual((source, bars[-1].day), ("naver", date(2026, 12, 14)))

    def test_fresh_first_source_stops_early(self):
        spec = ta.TICKER_BY_ID["NVDA"]
        fresh = trading_bars(date(2026, 12, 11), 300, market="US")
        with mock.patch.object(ta, "fetch_yfinance", return_value=fresh):
            bars, source, _ = ta.fetch_bars(spec, date(2026, 12, 14), self.NOW)
        self.assertEqual((source, bars[-1].day), ("yfinance", date(2026, 12, 11)))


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


# ───────────────────────── 네이버 일봉 스냅샷: 한 번만 읽고 모두가 나눠 쓴다 ─────────────────────────

def _business_days(end: date, count: int) -> list[date]:
    out: list[date] = []
    day = end
    while len(out) < count:
        if day.weekday() < 5:
            out.append(day)
        day -= timedelta(days=1)
    return list(reversed(out))


def chart_rows(last_close: float, base: float, end: date = date(2026, 12, 15), count: int = 300) -> list[dict]:
    rows = []
    days = _business_days(end, count)
    for i, day in enumerate(days):
        close = last_close if i == len(days) - 1 else base + i
        rows.append(
            {
                "localDate": day.strftime("%Y%m%d"),
                "openPrice": close - 5,
                "highPrice": close + 20,
                "lowPrice": close - 20,
                "closePrice": close,
                "accumulatedTradingVolume": 1000 + i,
            }
        )
    return rows


BASES = {"005930": 170000.0, "000660": 1100000.0, "KOSPI": 5000.0, "KOSDAQ": 1000.0}


class FakeNaver:
    """requests.get 대체. 차트 주소는 받을 때마다 마지막 봉 종가가 +100 씩 달라진다(시각마다 움직이는 오늘 봉). 그 밖의 주소는 연결 실패."""

    def __init__(self, first_last: dict[str, float]):
        self.first_last = dict(first_last)
        self.reads: dict[str, int] = {}
        self.other_urls: list[str] = []

    def __call__(self, url, params=None, headers=None, timeout=None, **kwargs):
        import requests

        code = next((c for c in BASES if url.endswith(f"/{c}/day")), None)
        if "api.stock.naver.com/chart/" not in url or code is None:
            self.other_urls.append(url)
            raise requests.ConnectionError("offline")
        n = self.reads.get(code, 0)
        self.reads[code] = n + 1
        last = self.first_last[code] + 100 * n if code in ("005930", "000660") else self.first_last[code] + n
        rows = chart_rows(last, BASES[code])

        class Resp:
            status_code = 200

            def raise_for_status(self):
                return None

            def json(self_inner):
                return rows

        return Resp()


FIRST = {"005930": 172900.0, "000660": 1159000.0, "KOSPI": 5010.04, "KOSDAQ": 1040.5}


class DailySnapshotTests(unittest.TestCase):
    def setUp(self):
        np_.reset_daily_snapshot()
        self.addCleanup(np_.reset_daily_snapshot)

    def test_every_consumer_shares_one_read_per_ticker(self):
        fake = FakeNaver(FIRST)
        spec = ta.TICKER_BY_ID["005930"]
        end = date(2026, 12, 15)
        with mock.patch("requests.get", fake):
            bars = np_.fetch_naver_bars("005930", end - timedelta(days=80), end)
            ohlc = np_.fetch_naver_ohlc("005930", end - timedelta(days=170), end)
            ta_bars = ta.fetch_naver(spec, end - timedelta(days=520), end)
            again = np_.fetch_naver_bars("005930", end - timedelta(days=14), end + timedelta(days=1))
        self.assertEqual(fake.reads, {"005930": 1})
        self.assertEqual(bars[-1][1], 172900.0)
        self.assertEqual(ohlc[-1]["close"], 172900.0)
        self.assertEqual(ta_bars[-1].close, 172900.0)
        self.assertEqual(again[-1][1], 172900.0)
        self.assertEqual(np_.daily_read_count("005930"), 1)

    def test_stock_and_index_are_separate_keys_and_new_run_reads_again(self):
        fake = FakeNaver(FIRST)
        end = date(2026, 12, 15)
        with mock.patch("requests.get", fake):
            np_.fetch_naver_bars("KOSPI", end - timedelta(days=60), end, index=True)
            np_.fetch_naver_bars("KOSPI", end - timedelta(days=60), end, index=True)
            np_.fetch_naver_bars("KOSDAQ", end - timedelta(days=60), end, index=True)
            self.assertEqual(fake.reads, {"KOSPI": 1, "KOSDAQ": 1})
            np_.reset_daily_snapshot()
            fresh = np_.fetch_naver_bars("KOSPI", end - timedelta(days=60), end, index=True)
        self.assertEqual(fake.reads["KOSPI"], 2)
        self.assertAlmostEqual(fresh[-1][1], FIRST["KOSPI"] + 1)

    def test_range_filter_does_not_leak_other_days(self):
        fake = FakeNaver(FIRST)
        end = date(2026, 12, 15)
        with mock.patch("requests.get", fake):
            week = np_.fetch_naver_bars("005930", date(2026, 12, 9), date(2026, 12, 11))
        self.assertEqual([d for d, _ in week], [date(2026, 12, 9), date(2026, 12, 10), date(2026, 12, 11)])

    def test_apply_daily_snapshot_aligns_ta_last_bar_and_widens_range(self):
        spec = ta.TICKER_BY_ID["005930"]
        end = date(2026, 12, 15)
        pykrx_bars = trading_bars(end, 300, start_close=170000.0, step=10.0)
        pykrx_bars[-1] = ta.Bar(end, 172000.0, 172500.0, 171000.0, 172700.0, 20000000.0)  # pykrx 가 다른 시각에 받은 값
        fake = FakeNaver(FIRST)
        with mock.patch("requests.get", fake):
            out, changed = ta.apply_daily_snapshot(spec, pykrx_bars, end)
        self.assertTrue(changed)
        self.assertEqual(out[-1].close, 172900.0)
        self.assertGreaterEqual(out[-1].high, 172900.0)
        self.assertLessEqual(out[-1].low, 172900.0)
        self.assertEqual(out[:-1], pykrx_bars[:-1])
        self.assertEqual(out[-1].day, end)

    def test_apply_daily_snapshot_leaves_unrelated_cases_alone(self):
        end = date(2026, 12, 15)
        stock = ta.TICKER_BY_ID["005930"]
        bars = trading_bars(end, 300, start_close=170000.0, step=10.0)
        with mock.patch("requests.get", FakeNaver(FIRST)):
            # 미국 종목은 대상 아님
            us = trading_bars(date(2026, 12, 11), 300, market="US")
            self.assertEqual(ta.apply_daily_snapshot(ta.TICKER_BY_ID["NVDA"], us, date(2026, 12, 11)), (us, False))
            # 마지막 봉 날짜가 스냅샷에 없으면(스냅샷이 더 오래됨) 그대로
            old = [b for b in bars if b.day <= date(2026, 12, 11)]
            out, changed = ta.apply_daily_snapshot(stock, old, date(2026, 12, 15), rows=chart_rows(172900.0, 170000.0, end=date(2026, 12, 10)))
            self.assertEqual((out, changed), (old, False))
            # 5% 넘게 다르면(조정·분할) 덮지 않는다
            far = chart_rows(100000.0, 170000.0)
            self.assertEqual(ta.apply_daily_snapshot(stock, bars, end, rows=far)[1], False)
        # 일봉을 못 받으면 받은 봉 그대로
        import requests

        with mock.patch("requests.get", side_effect=requests.ConnectionError("x")):
            np_.reset_daily_snapshot()
            self.assertEqual(ta.apply_daily_snapshot(stock, bars, end), (bars, False))

    def test_index_volume_is_kept_none_when_source_has_none(self):
        end = date(2026, 12, 15)
        spec = ta.TICKER_BY_ID["KS11"]
        bars = [ta.Bar(b.day, b.open, b.high, b.low, b.close, None) for b in trading_bars(end, 300, start_close=5000.0, step=0.5)]
        out, changed = ta.apply_daily_snapshot(spec, bars, end, rows=chart_rows(bars[-1].close + 3, 5000.0))
        self.assertTrue(changed)
        self.assertIsNone(out[-1].volume)


class FullRunConsistencyTests(unittest.TestCase):
    """generate() 한 번 + 저녁 재확인(verify_close) → 재생성을 가짜 네이버로 끝까지 돌린다. 오늘 봉은 읽을 때마다 값이 달라진다."""

    TARGET = date(2026, 12, 15)

    def setUp(self):
        import pandas as pd

        np_.reset_daily_snapshot()
        self.addCleanup(np_.reset_daily_snapshot)
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.out = Path(self.tmp.name)
        days = _business_days(self.TARGET, 80)
        columns = []
        data = {}
        for i, spec in enumerate(generate.ASSETS):
            base = 100.0 + i * 10
            data[(spec["ticker"], "Close")] = [base + k * 0.1 for k in range(len(days))]
            columns.append((spec["ticker"], "Close"))
        self.frame = pd.DataFrame(data, index=pd.DatetimeIndex([datetime(d.year, d.month, d.day) for d in days]))
        self.frame.columns = pd.MultiIndex.from_tuples(columns)
        # 한국 종목·지수의 야후 값은 네이버와 다른 값(어긋난 값)으로 둔다 → 네이버 채택
        for ticker, value in (("005930.KS", 171500.0), ("000660.KS", 1150000.0), ("^KS11", 5008.0), ("^KQ11", 1039.0)):
            self.frame[(ticker, "Close")] = [value + k for k in range(len(days))]

    def run_generate(self, fake: FakeNaver) -> dict:
        def fake_pykrx(spec, start, end):
            # pykrx 는 같은 '오늘 봉'을 다른 시각에 따로 받는다: 마지막 봉만 스냅샷과 다른 값
            first, step = {"005930": (172900.0, 10.0), "000660": (1159000.0, 100.0), "KS11": (5010.04, 0.5), "KQ11": (1040.5, 0.1)}[spec["id"]]
            bars = trading_bars(self.TARGET, 300, start_close=first - 299 * step, step=step)
            last = bars[-1]
            bars[-1] = ta.Bar(last.day, last.open, last.high + 7, last.low, last.close + 7, last.volume)
            return bars, True

        def fake_yf(spec, start, end):
            market = spec["market"]
            end_day = self.TARGET if market == "KR" else date(2026, 12, 14)
            base = {"KS11": 5000.0, "KQ11": 1000.0}.get(spec["id"], 100.0)
            bars = trading_bars(end_day, 300, start_close=base, step=0.5, market=market)  # 한국 종목·지수는 pykrx 가 먼저라 쓰이지 않는다
            last = bars[-1]
            bars[-1] = ta.Bar(last.day, last.open, last.high + 3, last.low, last.close + 3, last.volume)
            return bars

        class EveningClock(datetime):
            @classmethod
            def now(cls, tz=None):
                return datetime(2026, 12, 15, 21, 0, tzinfo=tz or KST)

        quiet = contextlib.redirect_stdout(io.StringIO())
        with mock.patch("requests.get", fake), \
                mock.patch.object(generate, "fetch_prices", return_value=self.frame), \
                mock.patch.object(generate, "fetch_macro", return_value={}), \
                mock.patch.object(generate, "fetch_releases", return_value={}), \
                mock.patch.object(generate, "load_fonts", return_value=(Path("a"), Path("b"))), \
                mock.patch.object(generate, "render_line_chart"), \
                mock.patch.object(generate, "render_table"), \
                mock.patch.object(generate, "build_post", return_value="본문\n"), \
                mock.patch.object(ta, "datetime", EveningClock), \
                mock.patch.object(ta, "fetch_pykrx", fake_pykrx), \
                mock.patch.object(ta, "fetch_yfinance", fake_yf), \
                mock.patch.object(generate.insights, "fetch_daily", return_value=({}, ["offline"])), \
                mock.patch.object(generate.insights, "fetch_stock_trend", side_effect=RuntimeError("offline")), \
                mock.patch.object(generate.insights, "fetch_index_trend", side_effect=RuntimeError("offline")), \
                mock.patch.object(generate.insights, "fetch_treasury", side_effect=RuntimeError("offline")), \
                mock.patch.object(generate.insights, "fetch_fred", side_effect=RuntimeError("offline")), \
                quiet, contextlib.redirect_stderr(io.StringIO()):
            generate.generate(self.TARGET.isoformat(), self.out)
        return json.loads((self.out / self.TARGET.isoformat() / "data.json").read_text(encoding="utf-8"))

    @staticmethod
    def screens(brief: dict) -> dict[str, dict[str, float]]:
        quotes = {q["id"]: q["close"] for q in brief["quotes"]}
        tech = {t["id"]: t["close"] for t in brief["technical"]["tickers"] if t.get("ok")}
        ins = {code: item["close"] for code, item in brief["insights"].get("krClose", {}).items()}
        snap = {code: item["close"] for code, item in brief["closeSnapshot"].items()}
        return {"tile": quotes, "technical": tech, "insights": ins, "snapshot": snap}

    def test_one_run_reads_each_ticker_once_and_every_screen_agrees(self):
        fake = FakeNaver(FIRST)
        brief = self.run_generate(fake)
        self.assertEqual(fake.reads, {"005930": 1, "000660": 1, "KOSPI": 1, "KOSDAQ": 1})
        screens = self.screens(brief)
        for code, expected in (("005930", 172900.0), ("000660", 1159000.0)):
            self.assertEqual(screens["tile"][code], expected)
            self.assertEqual(screens["technical"][code], expected, "기술적 분석 마지막 봉은 pykrx 가 아니라 스냅샷 값")
            self.assertEqual(screens["insights"][code], expected)
            self.assertEqual(screens["snapshot"][code], expected)
        for code, expected in (("KS11", 5010.04), ("KQ11", 1040.5)):
            self.assertAlmostEqual(screens["tile"][code], expected, places=2)
            self.assertAlmostEqual(screens["technical"][code], expected, places=2)
            self.assertAlmostEqual(screens["snapshot"][code], expected, places=2)
        # 헤드라인(제목·요약)은 같은 종가 문자열을 쓴다
        self.assertIn("172,900", json.dumps(brief["title"], ensure_ascii=False) + "".join(brief["summary"]))
        self.assertEqual(vc.find_inconsistencies(brief), [])
        self.assertEqual(fake.other_urls and [u for u in fake.other_urls if "chart/domestic" in u], [])

    def test_evening_recheck_detects_change_and_regeneration_updates_every_screen(self):
        fake1 = FakeNaver(FIRST)
        first = self.run_generate(fake1)
        self.assertEqual(self.screens(first)["tile"]["005930"], 172900.0)
        # 20:35 — 확정값이 달라졌다(삼성전자 172,700, 하이닉스 1,158,000)
        final = {"005930": 172700.0, "000660": 1158000.0, "KOSPI": 5010.04, "KOSDAQ": 1040.5}
        np_.reset_daily_snapshot()
        fake2 = FakeNaver(final)
        brief_dir = self.out / self.TARGET.isoformat()
        argv = ["verify_close.py", "--out", str(self.out), "--date", self.TARGET.isoformat()]
        buf = io.StringIO()
        with mock.patch("requests.get", fake2), mock.patch.object(sys, "argv", argv), contextlib.redirect_stdout(buf):
            vc.main()
        check = json.loads(buf.getvalue().strip().splitlines()[-1])
        self.assertEqual({m["id"] for m in check["mismatches"]}, {"005930", "000660"})
        self.assertEqual(check["stale"], [])
        # 재생성(스케줄러가 runPipeline 으로 하는 일) → 네 화면이 새 스냅샷 하나로 함께 바뀐다
        np_.reset_daily_snapshot()
        fake3 = FakeNaver(final)
        second = self.run_generate(fake3)
        self.assertEqual(fake3.reads["005930"], 1)
        screens = self.screens(second)
        for code, expected in (("005930", 172700.0), ("000660", 1158000.0)):
            for name in ("tile", "technical", "insights", "snapshot"):
                self.assertEqual(screens[name][code], expected, f"{name} {code}")
        # 다시 대조하면 일치
        np_.reset_daily_snapshot()
        buf = io.StringIO()
        with mock.patch("requests.get", FakeNaver(final)), mock.patch.object(sys, "argv", argv), contextlib.redirect_stdout(buf):
            vc.main()
        again = json.loads(buf.getvalue().strip().splitlines()[-1])
        self.assertEqual((again["mismatches"], again["stale"]), ([], []))
        self.assertTrue((brief_dir / "data.json").exists())

    def test_recheck_flags_screens_that_disagree_even_when_tile_matches_naver(self):
        fake = FakeNaver(FIRST)
        brief = self.run_generate(fake)
        ticker = next(t for t in brief["technical"]["tickers"] if t["id"] == "005930")
        ticker["close"] = ticker["close"] - 200.0
        brief["insights"]["krClose"]["000660"]["close"] += 1000.0
        found = vc.find_inconsistencies(brief)
        self.assertEqual(sorted(found), ["screens_differ:000660:insights", "screens_differ:005930:technical"])
        # 오래된 브리프(technical·krClose 없음)는 비교하지 않는다
        legacy = {key: value for key, value in brief.items() if key not in ("technical", "closeSnapshot")}
        legacy["insights"] = {"items": [], "missing": []}
        self.assertEqual(vc.find_inconsistencies(legacy), [])
        # 기술적 분석 기준일이 다르면(예: 마지막 봉이 하루 전) 같은 날이 아니므로 비교하지 않는다
        ticker["asOf"] = "2026-12-14"
        self.assertNotIn("screens_differ:005930:technical", vc.find_inconsistencies(brief))


class VerifyCloseUnitTests(unittest.TestCase):
    QUOTES = [
        {"id": "005930", "ticker": "005930.KS", "close": 172700.0, "prevClose": 175200.0},
        {"id": "KS11", "ticker": "^KS11", "close": 5010.04, "prevClose": 4990.1},
        {"id": "GSPC", "ticker": "^GSPC", "close": 6000.0, "prevClose": 5990.0},
    ]

    def bars(self, close: float):
        return {"005930": [(date(2026, 12, 14), 175200.0), (date(2026, 12, 15), close)], "KOSPI": [(date(2026, 12, 14), 4990.1), (date(2026, 12, 15), 5010.04)]}

    def test_match_and_mismatch(self):
        day = date(2026, 12, 15)
        self.assertEqual(vc.find_mismatches(self.QUOTES, self.bars(172700.0), day), [])
        found = vc.find_mismatches(self.QUOTES, self.bars(172900.0), day)
        self.assertEqual([m["id"] for m in found], ["005930"])
        self.assertEqual((found[0]["briefClose"], found[0]["naverClose"]), (172700.0, 172900.0))

    def test_prev_close_difference_also_counts_and_missing_day_is_skipped(self):
        day = date(2026, 12, 15)
        bars = self.bars(172700.0)
        bars["005930"][0] = (date(2026, 12, 14), 175000.0)
        self.assertEqual([m["id"] for m in vc.find_mismatches(self.QUOTES, bars, day)], ["005930"])
        self.assertEqual(vc.find_mismatches(self.QUOTES, self.bars(1.0), date(2026, 12, 20)), [])

    def test_index_tolerance_is_tight_and_us_is_ignored(self):
        day = date(2026, 12, 15)
        bars = self.bars(172700.0)
        bars["KOSPI"][1] = (day, 5010.2)
        self.assertEqual([m["id"] for m in vc.find_mismatches(self.QUOTES, bars, day)], ["KS11"])

    def test_fx_states(self):
        quotes = [{"ticker": "KRW=X", "close": 1470.0, "prevClose": 1468.0}]
        rows = [(date(2026, 12, 11), 1468.0), (date(2026, 12, 14), 1470.0)]
        self.assertEqual(vc.check_fx(quotes, rows, date(2026, 12, 14))["state"], "pending")
        rows.append((date(2026, 12, 15), 1472.0))
        self.assertEqual(vc.check_fx(quotes, rows, date(2026, 12, 14))["state"], "ok")
        self.assertEqual(vc.check_fx([{"ticker": "KRW=X", "close": 1471.0, "prevClose": 1468.0}], rows, date(2026, 12, 14))["state"], "mismatch")
        self.assertEqual(vc.check_fx([], rows, date(2026, 12, 14))["state"], "none")
        self.assertEqual(vc.check_fx(quotes, rows, date(2026, 12, 1))["state"], "unavailable")

    def test_legacy_tags(self):
        self.assertEqual(vc.legacy_tags(["#마감브리핑"], ""), ["legacy_hashtag"])
        self.assertEqual(vc.legacy_tags([], "글 #마감브리핑 끝"), ["legacy_hashtag"])
        self.assertEqual(vc.legacy_tags(["#장마감츄르"], "글"), [])


class PriceBasisWordingTests(unittest.TestCase):
    """한국 종목 출처 문구: 전부 네이버 / 일부만 네이버(누가 어디서 왔는지) / 하나도 없음."""

    def setUp(self):
        saved = {key: generate.PRICE_SOURCE.get(key) for key in ("naver", "naverIds", "yahooIds", "fxNaver", "fx")}
        self.addCleanup(generate.PRICE_SOURCE.update, saved)
        generate.PRICE_SOURCE.update({"fxNaver": False, "fx": None})

    def basis(self, naver: bool, ok: list[str], no: list[str]) -> str:
        generate.PRICE_SOURCE.update({"naver": naver, "naverIds": ok, "yahooIds": no})
        return generate.kr_price_basis_text()

    def test_all_naver_keeps_the_original_sentence(self):
        self.assertEqual(self.basis(True, ["코스피", "코스닥", "삼성전자", "SK하이닉스"], []), "한국 종목: 네이버 금융(KRX 체결 종가). ")

    def test_none_naver_has_no_korean_sentence(self):
        self.assertEqual(self.basis(False, [], ["삼성전자", "SK하이닉스"]), "")
        self.assertFalse(generate.naver_any())

    def test_partial_names_the_sources_with_correct_particles(self):
        text = self.basis(False, ["코스피", "삼성전자"], ["SK하이닉스"])
        self.assertEqual(
            text,
            "한국 종목: 코스피·삼성전자는 네이버 금융(KRX 체결 종가), SK하이닉스는 네이버를 받지 못해 Yahoo Finance 종가. ",
        )
        self.assertTrue(generate.naver_any())
        self.assertEqual(generate.source_text(), "네이버 금융(KRX)·Yahoo Finance")
        # 받침이 있는 이름은 '은'
        text = self.basis(False, ["삼성전자", "SK하이닉스"], ["코스닥"])
        self.assertIn("코스닥은 네이버를 받지 못해", text)
        self.assertIn("삼성전자·SK하이닉스는 네이버 금융", text)

    def test_partial_run_is_not_reported_as_all_yahoo_in_the_snapshot(self):
        generate.PRICE_SOURCE.update({"naver": False, "naverIds": ["삼성전자"], "yahooIds": ["SK하이닉스"], "corrections": [], "closeSnapshot": {}})
        brief = generate.build_snapshot(date(2026, 12, 15), [], {}, {}, "제목")
        self.assertIn("삼성전자는 네이버 금융(KRX 체결 종가)", brief["priceBasis"])
        self.assertIn("SK하이닉스는 네이버를 받지 못해 Yahoo Finance 종가", brief["priceBasis"])
        self.assertIn("네이버 금융(KRX)", brief["sources"])

    def test_josa_pairs_follow_the_final_consonant(self):
        j = generate.insights.josa
        self.assertEqual(j("삼성전자", "은/는"), "삼성전자는")
        self.assertEqual(j("코스닥", "은/는"), "코스닥은")
        self.assertEqual(j("코스닥", "이/가"), "코스닥이")
        self.assertEqual(j("코스피", "이/가"), "코스피가")
        self.assertEqual(j("코스닥", "을/를"), "코스닥을")
        self.assertEqual(j("SK하이닉스", "을/를"), "SK하이닉스를")
        self.assertEqual(j("코스피", "과/와"), "코스피와")
        self.assertEqual(j("코스닥", "과/와"), "코스닥과")
        self.assertEqual(j("원/달러", "은/는"), "원/달러는")


if __name__ == "__main__":
    unittest.main()
