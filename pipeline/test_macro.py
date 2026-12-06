import unittest
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import macro_events as me

ET = ZoneInfo("America/New_York")


class FakeFred:
    def __init__(self, data):
        self.data = data

    def get(self, sid):
        return self.data.get(sid, {})


class MacroTests(unittest.TestCase):
    def test_parse_ff_number(self):
        self.assertEqual(me.parse_ff_number("94K"), 94.0)
        self.assertEqual(me.parse_ff_number("7.44M"), 7.44)
        self.assertEqual(me.parse_ff_number("-0.2%"), -0.2)
        self.assertEqual(me.parse_ff_number("55.0"), 55.0)
        self.assertIsNone(me.parse_ff_number(""))
        self.assertIsNone(me.parse_ff_number(None))
        self.assertIsNone(me.parse_ff_number("n/a"))

    def test_surprise(self):
        self.assertEqual(me.surprise(0.4, 0.3, 1), (0.1, "상회"))
        self.assertEqual(me.surprise(0.2, 0.3, 1), (-0.1, "하회"))
        self.assertEqual(me.surprise(0.3, 0.3, 1), (0.0, "부합"))
        self.assertEqual(me.surprise(150, 94, 0), (56.0, "상회"))
        self.assertEqual(me.surprise(None, 0.3, 1), (None, None))
        self.assertEqual(me.surprise(0.3, None, 1), (None, None))

    def test_rounding_half_up(self):
        self.assertEqual(me.rnd(0.25, 1), 0.3)
        self.assertEqual(me.rnd(0.35, 1), 0.4)

    def test_ism_schedule_uses_us_holidays(self):
        self.assertEqual(me.nth_business_day(2026, 12, 1), date(2026, 12, 1))
        self.assertEqual(me.nth_business_day(2026, 12, 3), date(2026, 12, 3))
        self.assertEqual(me.nth_business_day(2027, 1, 1), date(2027, 1, 4))  # 1/1 휴장
        self.assertEqual(me.nth_business_day(2027, 1, 3), date(2027, 1, 6))
        evs = me.ism_events(date(2026, 11, 20), date(2027, 1, 31))
        self.assertEqual([(e["type"], e["date"].isoformat()) for e in evs][:2], [("ISM_M", "2026-12-01"), ("ISM_S", "2026-12-03")])
        self.assertEqual(evs[0]["ref"], "2026-11")
        self.assertTrue(all(e["time"] == "10:00" for e in evs))

    def test_parse_bls_rows(self):
        import future

        html = (
            "<table><tr><td>Thursday, Dec 10, 2026</td><td>8:30 AM</td><td>Consumer Price Index for November 2026</td></tr>"
            "<tr><td>Tuesday, Dec 01, 2026</td><td>10:00 AM</td><td>Job Openings and Labor Turnover Survey for October 2026</td></tr>"
            "<tr><td>Friday, Dec 04, 2026</td><td>8:30 AM</td><td>Employment Situation for November 2026</td></tr>"
            "<tr><td>Monday</td><td>noise</td></tr></table>"
        ).replace("Dec 10", "December 10").replace("Dec 01", "December 1").replace("Dec 04", "December 4")
        rows = me.parse_bls_rows(html, future.strip_tags, future.MONTHS)
        got = {(r["type"], r["date"].isoformat(), r["time"], r["ref"]) for r in rows}
        self.assertIn(("CPI", "2026-12-10", "08:30", "2026-11"), got)
        self.assertIn(("JOLTS", "2026-12-01", "10:00", "2026-10"), got)
        self.assertIn(("EMP", "2026-12-04", "08:30", "2026-11"), got)

    def test_match_consensus_by_title_and_date(self):
        rows = [
            {"title": "Non-Farm Employment Change", "country": "USD", "date": "2026-12-04T08:30:00-05:00", "forecast": "94K", "previous": "165K"},
            {"title": "CPI m/m", "country": "USD", "date": "2026-12-10T08:30:00-05:00", "forecast": "0.3%", "previous": "0.4%"},
        ]
        row = me.match_consensus(rows, "EMP", date(2026, 12, 4), r"^Non-Farm Employment Change")
        self.assertEqual(me.parse_ff_number(row["forecast"]), 94.0)
        self.assertIsNone(me.match_consensus(rows, "EMP", date(2026, 12, 11), r"^Non-Farm Employment Change"))
        self.assertIsNone(me.match_consensus(rows, "CPI", date(2026, 12, 10), r"^Core CPI m/m"))

    def test_actual_values_from_fred(self):
        fred = FakeFred(
            {
                "PAYEMS": {"2026-08-01": 159000.0, "2026-09-01": 159128.0, "2026-10-01": 159293.0},
                "CPIAUCSL": {"2026-08-01": 335.0, "2026-09-01": 336.298, "2026-10-01": 337.476},
                "JTSJOL": {"2026-08-01": 7190.0, "2026-09-01": 7523.0},
                "UNRATE": {"2026-09-01": 4.2, "2026-10-01": 4.1},
                "DFEDTARU": {"2026-12-08": 4.0, "2026-12-09": 4.0, "2026-12-10": 3.75},
            }
        )
        self.assertEqual(me.actual_values("nfp", "2026-10", fred), (165.0, 128.0))
        self.assertEqual(me.actual_values("nfp", "2026-11", fred)[0], None)
        self.assertEqual(me.actual_values("cpi_mm", "2026-10", fred), (0.4, 0.4))
        self.assertEqual(me.actual_values("jolts", "2026-09", fred), (7.52, 7.19))
        self.assertEqual(me.actual_values("unrate", "2026-10", fred), (4.1, 4.2))
        self.assertEqual(me.actual_values("ffr", "", fred, decision=date(2026, 12, 9)), (3.75, 4.0))
        self.assertEqual(me.actual_values("ffr", "", fred, decision=date(2027, 3, 18))[0], None)

    def _bars(self, start, closes, step=5):
        return [(start + timedelta(minutes=step * i), c) for i, c in enumerate(closes)]

    def test_reaction_from_series_complete_and_partial(self):
        release = datetime(2026, 12, 4, 8, 30, tzinfo=ET).astimezone(timezone.utc)
        start = release - timedelta(minutes=30)
        closes = [4.00 + 0.01 * i for i in range(20)]  # 5분마다 +0.01
        bars = self._bars(start, closes)
        done = me.reaction_from_series(bars, release, release + timedelta(hours=2))
        self.assertTrue(done["complete"])
        # 발표 직전 봉(시작 release-5분)의 종가 → 발표+30분에 끝나는 봉(시작 release+25분)의 종가
        self.assertAlmostEqual(done["before"], closes[5])
        self.assertAlmostEqual(done["after"], closes[11])
        self.assertEqual(done["elapsedMin"], 30)
        partial = me.reaction_from_series(bars, release, release + timedelta(minutes=12))
        self.assertFalse(partial["complete"])
        self.assertLessEqual(partial["elapsedMin"], 15)
        self.assertIsNone(me.reaction_from_series(bars, release - timedelta(hours=3), release + timedelta(hours=2)))
        self.assertIsNone(me.reaction_from_series([], release, release))

    def test_delta_items(self):
        self.assertEqual(me.delta_item("yield", 4.00, 4.06), {"delta": 6.0, "unit": "bp"})
        self.assertEqual(me.delta_item("pct", 100.0, 100.5), {"delta": 0.5, "unit": "%"})
        k = me.delta_item("krw", 1330.0, 1335.5)
        self.assertEqual((k["delta"], k["pct"]), (5.5, 0.41))

    def test_daily_change(self):
        closes = {"2026-12-03": 10.0, "2026-12-04": 11.0}
        self.assertEqual(me.daily_change(closes, date(2026, 12, 4)), {"prev": 10.0, "close": 11.0})
        self.assertIsNone(me.daily_change(closes, date(2026, 12, 7)))
        self.assertIsNone(me.daily_change({"2026-12-04": 1.0}, date(2026, 12, 4)))

    def test_fred_failure_is_friendly_cached_and_logged_separately(self):
        import json
        import tempfile
        from pathlib import Path
        from unittest import mock

        with tempfile.TemporaryDirectory() as tmp:
            store = Path(tmp)
            # 1) 성공 → 디스크에 보관
            with mock.patch.object(me, "fred_csv", return_value={"2026-09-01": 7.52}):
                f = me.Fred("2026-01-01", store / "fred-cache.json")
                self.assertEqual(f.get("JTSJOL"), {"2026-09-01": 7.52})
            # 2) 실패 → 보관본으로 대체, 원문 오류는 errors 에만
            with mock.patch.object(me, "fred_csv", side_effect=RuntimeError("HTTPError 503")):
                f2 = me.Fred("2026-01-01", store / "fred-cache.json")
                self.assertEqual(f2.get("JTSJOL"), {"2026-09-01": 7.52})
                self.assertIn("JTSJOL", f2.failed)
                self.assertTrue(any("JTSJOL" in e for e in f2.errors))
                # 3) 전체 조립: 화면용 notes 에는 원문 오류(FRED/HTTPError)가 없고 diagnostics 에만 있다
                now = datetime(2026, 12, 2, 6, 0, tzinfo=timezone.utc)  # JOLTS 발표(12/2 00:00 KST = 12/1 15:00Z) 이후
                sched = [{"type": "JOLTS", "date": date(2026, 12, 1), "time": "10:00", "ref": "2026-10"}]
                with mock.patch.object(me, "collect_schedule", return_value=sched), mock.patch.object(me, "fetch_consensus", return_value=[]), mock.patch.object(me, "fetch_market", return_value={}):
                    data = me.build(now, store)
        shown = json.dumps({k: v for k, v in data.items() if k != "diagnostics"}, ensure_ascii=False)
        self.assertNotIn("HTTPError", shown)
        self.assertNotIn("FRED JTSJOL", shown)
        self.assertTrue(any("JTSJOL" in d for d in data["diagnostics"]))
        self.assertTrue(data["notes"] and "다시" in data["notes"][0])
        ev = data["events"][0]
        self.assertEqual(ev["status"], "pending")  # 실제치가 아직 없으면 '집계 중' 으로 남고 다음 갱신 때 다시 시도
        self.assertTrue(any("실제치 확인 중" in n for n in ev["notes"]))


class IsmActualTests(unittest.TestCase):
    """QA v10 #8: ISM 실제치는 ISM 공식 보도자료(PR Newswire) 제목에서 읽는다."""

    HTML = (
        '<a href="/news-releases/manufacturing-pmi-at-55-4-november-2026-ism-manufacturing-pmi-report-302952974.html">x</a>'
        '<a href="/news-releases/manufacturing-pmi-at-55-5-october-2026-ism-manufacturing-pmi-report-302925617.html">x</a>'
        '<a href="/news-releases/manufacturing-pmi-at-54-may-2026-ism-manufacturing-pmi-report-302786165.html">x</a>'
        '<a href="/news-releases/services-pmi-at-54-5-october-2026-ism-services-pmi-report-302900000.html">x</a>'
        '<a href="/news-releases/something-else-302.html">x</a>'
    )

    def test_parse_links(self):
        got = me.parse_ism_links(self.HTML)
        self.assertEqual(got[("ISM_M", "2026-11")], 55.4)
        self.assertEqual(got[("ISM_M", "2026-10")], 55.5)
        self.assertEqual(got[("ISM_M", "2026-05")], 54.0)
        self.assertEqual(got[("ISM_S", "2026-10")], 54.5)
        self.assertEqual(len(got), 4)

    def test_actual_and_previous(self):
        ism = me.parse_ism_links(self.HTML)
        self.assertEqual(me.actual_values("ism_m", "2026-11", FakeFred({}), ism=ism), (55.4, 55.5))
        self.assertEqual(me.actual_values("ism_m", "2026-12", FakeFred({}), ism=ism), (None, 55.4))
        self.assertEqual(me.actual_values("ism_s", "2026-11", FakeFred({}), ism=ism), (None, 54.5))
        self.assertEqual(me.actual_values("ism_m", "2026-11", FakeFred({})), (None, None))

    def test_surprise_for_published_value(self):
        self.assertEqual(me.surprise(55.4, 55.0, 1), (0.4, "상회"))

    def test_metrics_use_ism_kind(self):
        self.assertEqual(me.METRICS["ISM_M"][0][5], "ism_m")
        self.assertEqual(me.METRICS["ISM_S"][0][5], "ism_s")


if __name__ == "__main__":
    unittest.main()
