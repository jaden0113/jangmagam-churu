import math
import statistics
import unittest
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import technical as ta

KST = ZoneInfo("Asia/Seoul")


def bars_from_closes(closes: list[float], volume: float | None = 100.0, start: date = date(2025, 1, 6)) -> list[ta.Bar]:
    day = start
    out = []
    for close in closes:
        out.append(ta.Bar(day, close, close + 1, max(close - 1, 0.01), close, volume))
        day += timedelta(days=1)
    return out


class RuleTests(unittest.TestCase):
    def test_score_order_cannot_be_overtaken_by_recency(self):
        ordered = ["ma_cross", "macd_cross", "rsi_extreme", "bb_break", "volume_surge"]
        scores = [ta.SIGNAL_SCORES[kind] for kind in ordered]
        self.assertEqual(scores, sorted(scores, reverse=True))
        for left, right in zip(scores, scores[1:]):
            self.assertGreater(right, ta.RECENCY_BONUS_MAX)
            self.assertGreater(left, right + ta.RECENCY_BONUS_MAX)

    def test_source_order(self):
        kr = ta.TICKER_BY_ID["005930"]
        us = ta.TICKER_BY_ID["NVDA"]
        self.assertEqual(ta.source_order(kr), ["pykrx", "yfinance", "naver"])
        self.assertEqual(ta.source_order(us), ["yfinance"])

    def test_select_bars_prefers_full_history_in_priority_order(self):
        short = [object()] * 80
        full = [object()] * 220
        self.assertEqual(ta.select_bars([("pykrx", full, False), ("yfinance", full, False)])[0], "pykrx")
        self.assertEqual(ta.select_bars([("pykrx", short, True), ("yfinance", full, False)])[0], "yfinance")
        self.assertEqual(ta.select_bars([("pykrx", short, False), ("yfinance", short, False), ("naver", short, False)])[0], "pykrx")
        self.assertIsNone(ta.select_bars([("pykrx", [object()] * 10, False)]))

    def test_stack_and_trend(self):
        up = {20: 4.0, 60: 3.0, 120: 2.0, 200: 1.0}
        down = {20: 1.0, 60: 2.0, 120: 3.0, 200: 4.0}
        mixed = {20: 3.0, 60: 1.0, 120: 4.0, 200: 2.0}
        tied = {20: 2.0, 60: 2.0, 120: 1.0, 200: 1.0}
        self.assertEqual(ta.stack_of(up), "정배열")
        self.assertEqual(ta.stack_of(down), "역배열")
        self.assertEqual(ta.stack_of(mixed), "혼조")
        self.assertEqual(ta.stack_of(tied), "혼조")
        self.assertEqual(ta.trend_of("정배열", "위"), "up")
        self.assertEqual(ta.trend_of("정배열", "아래"), "sideways")
        self.assertEqual(ta.trend_of("정배열", "같음"), "sideways")
        self.assertEqual(ta.trend_of("역배열", "아래"), "down")
        self.assertEqual(ta.trend_of("역배열", "위"), "sideways")
        self.assertEqual(ta.trend_of("혼조", "위"), "sideways")

    def test_rsi_bounds_are_inclusive(self):
        self.assertEqual(ta.rsi_zone(70), "과매수")
        self.assertEqual(ta.rsi_zone(70.0), "과매수")
        self.assertEqual(ta.rsi_zone(69.999), "중립")
        self.assertEqual(ta.rsi_zone(30), "과매도")
        self.assertEqual(ta.rsi_zone(30.001), "중립")
        self.assertEqual(ta.rsi_zone(50), "중립")

    def test_alignment(self):
        self.assertEqual(ta.alignment_of([1, 1, 1, 1]), "match")
        self.assertEqual(ta.alignment_of([1, 0, 1, 1]), "match")
        self.assertEqual(ta.alignment_of([-1, -1, 0, -1]), "match")
        self.assertEqual(ta.alignment_of([1, -1, 1, 1]), "mixed")
        self.assertEqual(ta.alignment_of([0, 0, 0, 0]), "mixed")

    def test_ma_cross_inside_and_outside_window(self):
        days = [date(2026, 1, 1) + timedelta(days=i) for i in range(40)]
        short = [0.0] * 40
        long = [1.0] * 40
        # 6거래일 전(인덱스 -6)에 올라선 뒤 유지되면 5일 창 안에는 교차가 없다
        for i in range(-6, 0):
            short[i] = 2
        events = ta.find_crosses(short, long, days, "20/60", ta.MA_CROSS_WINDOW)
        self.assertEqual(events, [])
        # 최근 5거래일의 마지막 날 골든크로스
        short = [0.0] * 40
        long = [1.0] * 40
        short[-1] = 2
        events = ta.find_crosses(short, long, days, "20/60", ta.MA_CROSS_WINDOW)
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["kind"], "golden")
        self.assertEqual(events[0]["date"], days[-1].isoformat())
        self.assertEqual(events[0]["pair"], "20/60")
        # 이미 위에 있으면 크로스가 아니다
        short = [2.0] * 40
        long = [1.0] * 40
        self.assertEqual(ta.find_crosses(short, long, days, "60/120", ta.MA_CROSS_WINDOW), [])
        # 데드크로스
        short = [2.0] * 40
        long = [1.0] * 40
        short[-2] = 0
        short[-1] = 0
        events = ta.find_crosses(short, long, days, "60/120", ta.MA_CROSS_WINDOW)
        self.assertEqual(events[0]["kind"], "dead")
        self.assertEqual(events[0]["date"], days[-2].isoformat())

    def test_bollinger_uses_population_std(self):
        closes = [float(i) for i in range(1, 21)]
        bb = ta.bollinger_at(closes, len(closes) - 1)
        mean = statistics.fmean(closes)
        self.assertAlmostEqual(bb["mid"], mean)
        self.assertAlmostEqual(bb["upper"], mean + 2 * statistics.pstdev(closes))
        self.assertAlmostEqual(bb["lower"], mean - 2 * statistics.pstdev(closes))
        sample = mean + 2 * statistics.stdev(closes)
        self.assertGreater(abs(bb["upper"] - sample), 0.05)

    def test_band_state_percentiles(self):
        self.assertEqual(ta.band_state(list(range(120))), "확장")
        self.assertEqual(ta.band_state(list(range(119, -1, -1))), "수축")
        self.assertEqual(ta.band_state([50.0] * 120), "보통")
        self.assertEqual(ta.band_state(list(range(30))), "보통")

    def test_volume_ratio_excludes_today_and_uses_thresholds(self):
        surge = ta._volume_block([100.0] * 20 + [150.0])
        self.assertEqual(surge["state"], "급증")
        self.assertAlmostEqual(surge["ratio"], 1.5)
        quiet = ta._volume_block([100.0] * 20 + [70.0])
        self.assertEqual(quiet["state"], "감소")
        self.assertAlmostEqual(quiet["ratio"], 0.7)
        self.assertEqual(ta._volume_block([100.0] * 20 + [149.0])["state"], "보통")
        self.assertEqual(ta._volume_block([100.0] * 20 + [70.01])["state"], "보통")
        self.assertIsNone(ta._volume_block([None] * 40))
        self.assertIsNone(ta._volume_block([0.0] * 40))

    def test_nearest_swing_is_the_closest_price(self):
        day = date(2026, 1, 5)
        bars = []
        for i in range(80):
            high, low, close = 101.0, 99.0, 100.0
            if i == 30:
                low = 70
            if i == 40:
                high = 130
            if i == 70:
                high = 110
            bars.append(ta.Bar(day, close, high, low, close, 100))
            day += timedelta(days=1)
        support, resistance = ta.nearest_levels(bars, 100)
        self.assertEqual(support[1], 70)
        self.assertEqual(resistance[1], 110)

    def test_session_cap_drops_unconfirmed_and_us_same_day(self):
        tenth = date(2026, 12, 10)
        eleventh = date(2026, 12, 11)
        christmas = date(2026, 12, 25)
        bars = [
            ta.Bar(tenth, 1, 1, 1, 1, 1),
            ta.Bar(eleventh, 2, 2, 2, 2, 1),
            ta.Bar(christmas, 3, 3, 3, 3, 1),
            ta.Bar(date(2026, 12, 12), 4, 4, 4, 4, 1),
        ]
        after = datetime(2026, 12, 11, 17, 0, tzinfo=KST)
        before = datetime(2026, 12, 11, 10, 0, tzinfo=KST)
        kr_after = ta.clip_bars(bars, "KR", eleventh, after)
        self.assertEqual([bar.day for bar in kr_after], [tenth, eleventh])
        kr_before = ta.clip_bars(bars, "KR", eleventh, before)
        self.assertEqual([bar.day for bar in kr_before], [tenth])
        us = ta.clip_bars(bars, "US", eleventh, after)
        self.assertEqual([bar.day for bar in us], [tenth])

    def test_uptrend_template_and_downtrend(self):
        up = ta.analyze_bars(ta.TICKER_BY_ID["005930"], bars_from_closes([100 + i for i in range(220)], volume=100))
        self.assertEqual(up["trend"], "up")
        self.assertEqual(up["stack"], "정배열")
        self.assertEqual(up["alignment"], "match")
        self.assertEqual(up["alignmentLabel"], "일치")
        self.assertEqual(up["rsiZone"], "과매수")
        self.assertGreaterEqual(up["rsi"], 70)
        self.assertIn("상승으로 봅니다", up["text"])
        self.assertIn("신호가 일치합니다", up["text"])
        self.assertNotIn("거래량은", up["text"])
        down_bars = bars_from_closes([400 - i for i in range(220)])
        down = ta.analyze_bars(ta.TICKER_BY_ID["KS11"], down_bars)
        self.assertEqual(down["trend"], "down")
        self.assertEqual(down["stack"], "역배열")
        self.assertEqual(down["rsiZone"], "과매도")
        self.assertLessEqual(down["rsi"], 30)
        self.assertEqual(down["alignment"], "match")
        self.assertIn("하락으로 봅니다", down["text"])

    def test_volume_surge_outranks_nothing_above_rsi(self):
        closes = [100 + i for i in range(220)]
        volumes = [100.0] * 219 + [200.0]
        day = date(2025, 1, 6)
        bars = []
        for close, volume in zip(closes, volumes):
            bars.append(ta.Bar(day, close, close + 1, close - 1, close, volume))
            day += timedelta(days=1)
        row = ta.analyze_bars(ta.TICKER_BY_ID["000660"], bars)
        self.assertEqual(row["volume"]["state"], "급증")
        self.assertAlmostEqual(row["volume"]["ratio"], 2.0)
        kinds = {signal["kind"] for signal in row["signals"]}
        self.assertIn("rsi_extreme", kinds)
        self.assertIn("volume_surge", kinds)
        picked = ta.pick_strongest([row])
        self.assertEqual(picked["kind"], "rsi_extreme")
        self.assertIn("과매수", picked["text"])

    def test_index_without_volume_omits_volume(self):
        row = ta.analyze_bars(ta.TICKER_BY_ID["KS11"], bars_from_closes([100 + i * 0.5 for i in range(220)], volume=None))
        self.assertIsNone(row["volume"])
        self.assertNotIn("거래량", row["text"])
        self.assertTrue(all(signal["kind"] != "volume_surge" for signal in row["signals"]))

    def test_pick_strongest_orders_cross_above_rsi_and_keeps_ticker_order(self):
        rsi = {"kind": "rsi_extreme", "date": "2026-12-11", "score": ta.SIGNAL_SCORES["rsi_extreme"] + 4, "rsi": 72.0}
        cross = {"kind": "ma_cross", "date": "2026-12-08", "score": ta.SIGNAL_SCORES["ma_cross"], "pair": "20/60", "direction": "golden"}
        volume = {"kind": "volume_surge", "date": "2026-12-11", "score": ta.SIGNAL_SCORES["volume_surge"] + 4, "ratio": 2.0}
        bb = {"kind": "bb_break", "date": "2026-12-11", "score": ta.SIGNAL_SCORES["bb_break"] + 4, "pctB": 1.2, "direction": "upper"}
        rows = [
            {"ok": True, "id": "KS11", "name": "코스피", "market": "KR", "signals": [volume]},
            {"ok": True, "id": "005930", "name": "삼성전자", "market": "KR", "signals": [rsi]},
        ]
        self.assertEqual(ta.pick_strongest(rows)["id"], "005930")
        rows[0]["signals"] = [cross]
        self.assertEqual(ta.pick_strongest(rows)["kind"], "ma_cross")
        self.assertIn("골든크로스", ta.pick_strongest(rows)["text"])
        rows = [
            {"ok": True, "id": "KS11", "name": "코스피", "market": "KR", "signals": [bb]},
            {"ok": True, "id": "005930", "name": "삼성전자", "market": "KR", "signals": [volume]},
        ]
        self.assertEqual(ta.pick_strongest(rows)["kind"], "bb_break")
        tie = {"kind": "rsi_extreme", "date": "2026-12-11", "score": 204, "rsi": 71.0}
        rows = [
            {"ok": True, "id": "KQ11", "name": "코스닥", "market": "KR", "signals": [tie]},
            {"ok": True, "id": "KS11", "name": "코스피", "market": "KR", "signals": [dict(tie)]},
        ]
        # 같은 점수·날짜면 목록에서 앞선 종목
        self.assertEqual(ta.pick_strongest(rows)["id"], "KQ11")

    def test_no_signal_and_all_missing_headlines(self):
        quiet = ta.pick_strongest([{"ok": True, "id": "KS11", "name": "코스피", "market": "KR", "signals": []}])
        self.assertIn("두드러진 신호", quiet["text"])
        self.assertIsNone(quiet["id"])
        empty = ta.pick_strongest([ta.missing_ticker(spec) for spec in ta.TICKERS])
        self.assertIn("계산된 종목", empty["text"])

    def test_failed_ticker_is_missing_and_does_not_abort(self):
        good = bars_from_closes([100 + i for i in range(220)])

        def fetch(spec, target, now):
            del target, now
            if spec["id"] == "NVDA":
                raise RuntimeError("시세 없음")
            if spec["id"] == "SOX":
                return None
            if spec["id"] == "KQ11":
                return (good[:10], "pykrx", False)
            return (good, "naver" if spec["market"] == "KR" else "yfinance", False)

        report = ta.build_for_brief(date(2026, 12, 11), now=datetime(2026, 12, 11, 17, 0, tzinfo=KST), fetch=fetch)
        by_id = {row["id"]: row for row in report["tickers"]}
        self.assertEqual([row["id"] for row in report["tickers"]], [spec["id"] for spec in ta.TICKERS])
        for missing_id in ("NVDA", "SOX", "KQ11"):
            self.assertFalse(by_id[missing_id]["ok"])
            self.assertEqual(by_id[missing_id]["message"], "데이터 없음")
            self.assertIsNone(by_id[missing_id]["source"])
            self.assertNotIn("close", by_id[missing_id])
        self.assertTrue(by_id["005930"]["ok"])
        self.assertEqual(by_id["005930"]["source"], "naver")
        self.assertTrue(by_id["GSPC"]["ok"])
        self.assertEqual(by_id["GSPC"]["source"], "yfinance")
        self.assertEqual(report["disclaimer"], ta.DISCLAIMER)
        self.assertIsNotNone(report["strongest"]["text"])
        self.assertFalse(math.isnan(by_id["005930"]["rsi"]))


if __name__ == "__main__":
    unittest.main()
