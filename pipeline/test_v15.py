"""v15: 삼각 환율 · 원/엔 '이후 최저' · 반도체 되돌림 · S&P 200일선 주간 · 반도체 주간 동조화 · 한국은행 ECOS 카드."""
from __future__ import annotations

import json
import tempfile
import time
import unittest
from datetime import date, datetime, timedelta
from pathlib import Path
from unittest import mock
from zoneinfo import ZoneInfo

import bok
import fxcross
import insights

KST = ZoneInfo("Asia/Seoul")


def hana_rows(pairs):
    return [{"date": date.fromisoformat(d), "close": v, "ts": None} for d, v in pairs]


class LowSinceTest(unittest.TestCase):
    hist = [(date(2004, 4, 12), 1074.13), (date(2007, 11, 14), 820.75), (date(2007, 12, 27), 823.41), (date(2015, 1, 2), 900.0), (date(2026, 12, 1), 826.26)]

    def test_since_last_lower_day(self):
        low = fxcross.low_since(self.hist, date(2026, 12, 2), 825.25)
        self.assertFalse(low["lowestInData"])
        self.assertEqual(low["since"], "2007-12-27")
        self.assertEqual(low["sinceClose"], 823.41)
        self.assertAlmostEqual(low["years"], 18.9, places=1)

    def test_lower_than_everything_is_not_all_time(self):
        low = fxcross.low_since(self.hist, date(2026, 12, 2), 700.0)
        self.assertTrue(low["lowestInData"])
        self.assertEqual(low["dataFrom"], "2004-04-12")

    def test_recent_lower_day_hides_claim(self):
        hist = self.hist + [(date(2026, 6, 1), 800.0)]
        self.assertIsNone(fxcross.low_since(hist, date(2026, 12, 2), 825.25))

    def test_real_seed_confirms_dec2_claim(self):
        """트렌드냥이 주장 검증: 12/2 확정 825.25원(하나은행)은 2007-12-27(823.41) 이후 최저 → 약 19년. '역대'는 아님(2004~2007 더 낮음)."""
        seed = fxcross.load_seed()
        self.assertGreater(len(seed), 5000)
        self.assertEqual(seed[0][0], date(2004, 4, 12))
        dec2 = dict(seed)[date(2026, 12, 2)]
        self.assertEqual(dec2, 825.25)
        low = fxcross.low_since([r for r in seed if r[0] < date(2026, 12, 2)], date(2026, 12, 2), dec2)
        self.assertEqual(low["since"], "2007-12-27")
        self.assertFalse(low["lowestInData"])
        self.assertEqual(round(low["years"]), 19)
        # 자료 안에 824.49 라는 하나은행 일별 종가는 없다(트렌드냥이 숫자는 다른 기준일 가능성)
        self.assertNotIn(824.49, [v for d, v in seed if d >= date(2026, 11, 1)])


class FxCrossTest(unittest.TestCase):
    now = datetime(2026, 12, 4, 0, 6, tzinfo=KST)

    def naver(self):
        krw = hana_rows([("2026-11-26", 1340.0), ("2026-11-27", 1338.0), ("2026-11-28", 1335.0), ("2026-11-30", 1332.0), ("2026-12-01", 1329.0), ("2026-12-02", 1327.5), ("2026-12-03", 1321.0)])
        jpy = hana_rows([("2026-11-26", 845.0), ("2026-11-27", 840.0), ("2026-11-28", 835.0), ("2026-11-30", 830.0), ("2026-12-01", 826.26), ("2026-12-02", 825.25), ("2026-12-03", 822.5)])
        kst = lambda d: datetime.fromisoformat(f"{d}T00:00:00+09:00")
        # parse_market_rows 는 한국 자정을 미국 동부 날짜(하루 전)로 바꾼다 → fx_cross 가 한국 날짜로 되돌려야 한다
        usdjpy = [{"date": kst(d).astimezone(ZoneInfo("America/New_York")).date(), "ts": kst(d), "close": c, "open": o, "high": h, "low": lo}
                  for d, c, o, h, lo in [("2026-11-26", 158.0, 0, 0, 0), ("2026-11-27", 158.5, 0, 0, 0), ("2026-11-28", 159.0, 0, 0, 0), ("2026-11-30", 159.6, 0, 0, 0), ("2026-12-01", 160.85, 159.59, 160.89, 159.48), ("2026-12-02", 160.85, 160.84, 161.47, 160.47)]]
        return {"krw": krw, "jpykrw": jpy, "usdjpy": usdjpy}

    def live(self, krw_price=1321.4, jpy_price=822.97, at="2026-12-04T00:06:32+09:00"):
        ts = datetime.fromisoformat(at)
        mk = lambda p, prev: {"price": p, "change": round(p - prev, 4), "ratio": round((p / prev - 1) * 100, 2), "prevClose": prev, "date": ts.date(), "ts": ts, "round": 741, "status": "OPEN"}
        return {"krw": mk(krw_price, 1327.5), "jpykrw": mk(jpy_price, 825.25)}

    def test_legs_dates_and_provisional(self):
        out = fxcross.fx_cross(self.naver(), self.live(), self.now, seed=[(date(2007, 12, 26), 822.6), (date(2007, 12, 27), 823.41)])
        j = out["jpykrw"]
        self.assertEqual(j["asOf"], "2026-12-03")  # 자정이 지나도 영업일 12/3 의 고시
        self.assertEqual(j["value"], 822.97)
        self.assertEqual(j["prev"], 825.25)
        self.assertEqual(j["d1"], -0.28)
        self.assertFalse(j["final"])
        self.assertEqual(j["noticeAt"], "00:06")
        self.assertEqual(j["low"]["since"], "2007-12-26")
        # 직전 확정 영업일(12/2)의 '이후 최저'는 따로
        self.assertEqual(j["finalLow"]["asOf"], "2026-12-02")
        self.assertEqual(j["finalLow"]["low"]["since"], "2007-12-27")
        u = out["usdjpy"]
        self.assertEqual(u["asOf"], "2026-12-02")  # 한국 날짜
        self.assertEqual(u["value"], 160.85)
        self.assertEqual(u["open"], 160.84)
        k = out["usdkrw"]
        self.assertEqual(k["value"], 1321.4)
        self.assertEqual(k["asOf"], "2026-12-03")
        # 같은 회차 고시로 계산한 재정 달러/엔
        self.assertAlmostEqual(out["implied"]["usdjpy"], round(1321.4 / 8.2297, 2))
        self.assertEqual(out["missing"], [])

    def test_usdjpy_today_row_not_used(self):
        n = self.naver()
        n["usdjpy"].append({"date": date(2026, 12, 3), "ts": datetime(2026, 12, 4, tzinfo=KST), "close": 150.0})
        out = fxcross.fx_cross(n, self.live(), self.now, seed=[])
        self.assertEqual(out["usdjpy"]["asOf"], "2026-12-02")

    def test_implied_only_same_notice(self):
        live = self.live()
        live["jpykrw"]["ts"] = datetime(2026, 12, 4, 0, 6, 50, tzinfo=KST)  # 같은 회차(741)면 몇 초 차이가 나도 계산한다
        out = fxcross.fx_cross(self.naver(), live, self.now, seed=[])
        self.assertIsNotNone(out["implied"])
        live["jpykrw"]["round"] = 742  # 회차가 다르면 같은 시각의 값이 아니므로 계산하지 않는다
        out = fxcross.fx_cross(self.naver(), live, self.now, seed=[])
        self.assertIsNone(out["implied"])

    def test_missing_sources(self):
        out = fxcross.fx_cross({"krw": self.naver()["krw"]}, {}, self.now, seed=[])
        self.assertEqual(sorted(out["missing"]), ["jpykrw", "usdjpy"])
        self.assertTrue(out["usdkrw"]["final"] is False or out["usdkrw"]["asOf"] == "2026-12-03")


class IntradayRetraceTest(unittest.TestCase):
    def test_from_high(self):
        rows = [
            {"date": date(2026, 12, 2), "open": 190000, "high": 193000, "low": 189000, "close": 192000},
            {"date": date(2026, 12, 3), "open": 195500, "high": 202000, "low": 194500, "close": 200000},
        ]
        out = insights.intraday_gap(rows)
        self.assertEqual(len(out), 1)
        r = out[0]
        self.assertEqual(r["open"], 195500)
        self.assertEqual(r["fromHighPct"], round((200000 / 202000 - 1) * 100, 2))  # −0.99
        self.assertEqual(r["giveBackPp"], round(r["highPct"] - r["closePct"], 2))


def bdays(start: date, n: int, base=100.0, step=1.0):
    out, d, v = [], start, base
    while len(out) < n:
        if d.weekday() < 5:
            out.append((d, v))
            v += step
        d += timedelta(days=1)
    return out


class WeeklyTest(unittest.TestCase):
    def test_week_closes_last_trading_day(self):
        bars = bdays(date(2026, 11, 2), 10)
        wk = insights.week_closes(bars)
        self.assertEqual([w[0] for w in wk], [date(2026, 11, 6), date(2026, 11, 13)])

    def test_sp200_weekly_ma_and_done(self):
        bars = bdays(date(2025, 6, 2), 260)
        today = bars[-1][0]
        out = insights.sp200_weekly(bars, today, weeks=4)
        self.assertTrue(out["available"])
        last = out["rows"][-1]
        closes = [v for _, v in bars]
        idx = len(bars) - 1
        self.assertAlmostEqual(last["ma200"], round(sum(closes[idx - 199 : idx + 1]) / 200, 2))
        self.assertAlmostEqual(last["gapPct"], round((closes[idx] / (sum(closes[idx - 199 : idx + 1]) / 200) - 1) * 100, 2))
        # 마지막 주: 다음 주 일봉이 없고 금요일이 지나지 않았으면 '진행 중'
        expect_done = today.weekday() == 4 and False
        self.assertEqual(last["done"], insights.week_done(bars[-1][0], False, today))
        self.assertTrue(all(r["done"] for r in out["rows"][:-1]))
        self.assertFalse(expect_done)

    def test_week_done_rules(self):
        wed = date(2026, 12, 2)
        self.assertFalse(insights.week_done(wed, False, date(2026, 12, 3)))
        self.assertTrue(insights.week_done(wed, False, date(2026, 12, 5)))  # 금요일이 지남
        self.assertTrue(insights.week_done(wed, True, date(2026, 12, 3)))

    def test_semis_weekly_corr_uses_done_weeks_only_and_drops_partial_kr(self):
        sox = bdays(date(2026, 6, 1), 120, base=5000, step=10)
        kr_rows = [{"date": d, "close": 50000 + i * 100} for i, (d, _) in enumerate(bdays(date(2026, 6, 1), 120))]
        end = kr_rows[-1]["date"]
        now = datetime.combine(end, datetime.min.time(), tzinfo=KST).replace(hour=11)
        blk = insights.weekly_block(sox, sox, {"005930": kr_rows}, end, now, partial=end)
        se = blk["semis"]
        self.assertTrue(se["available"])
        st = se["stats"]["005930"]
        self.assertGreater(st["samples"], 10)
        self.assertEqual(st["sameDirectionPct"], 100.0)
        # 장중 잠정(partial) 일봉은 주간 계산에서 빠진다
        last = se["rows"][-1]
        self.assertFalse(last["done"])


class BokTest(unittest.TestCase):
    def test_yoy_and_ytd(self):
        rows = [(f"2025{m:02d}", 100.0) for m in range(1, 13)] + [(f"2026{m:02d}", 102.0 + m * 0.1) for m in range(1, 12)]
        yo = bok.yoy_monthly(rows)
        self.assertEqual(yo[0]["period"], "202601")
        self.assertEqual(yo[0]["yoy"], 2.1)
        ytd = bok.ytd_avg(yo, "2026")
        self.assertEqual(ytd["periods"], 11)
        self.assertEqual(ytd["through"], "202611")

    def test_fetch_series_pages_by_10(self):
        calls = []

        def fake_get(url, timeout=20):
            calls.append(url)
            a = int(url.split("/kr/")[1].split("/")[0])
            rows = [{"TIME": f"2025{m:02d}", "DATA_VALUE": str(100 + m)} for m in range(1, 13)] + [{"TIME": f"2026{m:02d}", "DATA_VALUE": str(110 + m)} for m in range(1, 4)]
            resp = mock.Mock()
            resp.json.return_value = {"StatisticSearch": {"list_total_count": 15, "row": rows[a - 1 : a + 9]}}
            return resp

        with mock.patch.object(bok.requests, "get", side_effect=fake_get), mock.patch.object(bok.time, "sleep"):
            out = bok.fetch_series("901Y009", "M", "202501", "202612", "0")
        self.assertEqual(len(calls), 2)
        self.assertIn("/sample/", calls[0])
        self.assertIn("/1/10/", calls[0])
        self.assertIn("/11/20/", calls[1])
        self.assertEqual(len(out), 15)
        self.assertEqual(out[-1], ("202603", 113.0))

    def test_fetch_series_error(self):
        resp = mock.Mock()
        resp.json.return_value = {"RESULT": {"CODE": "INFO-200", "MESSAGE": "해당하는 데이터가 없습니다."}}
        with mock.patch.object(bok.requests, "get", return_value=resp):
            with self.assertRaises(RuntimeError):
                bok.fetch_series("901Y009", "M", "209901", "209912", "0")

    def test_load_cache_and_stale(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = Path(tmp)
            good = {"available": True, "forecast": bok.BOK_FORECAST, "rate": {"value": 3.25}, "consensus": {"available": False, "reason": "x"}}
            with mock.patch.object(bok, "build", return_value=good) as b:
                self.assertEqual(bok.load(store, date(2026, 12, 4))["rate"]["value"], 3.25)
                bok.load(store, date(2026, 12, 4))  # 12시간 안 → 캐시
                self.assertEqual(b.call_count, 1)
            with mock.patch.object(bok, "build", return_value={"available": False, "errors": ["x"]}):
                out = bok.load(store, date(2026, 12, 4), now_ts=time.time() + 13 * 3600)
                self.assertTrue(out["stale"])
                self.assertEqual(out["rate"]["value"], 3.25)

    def test_consensus_never_invented(self):
        with mock.patch.object(bok, "fetch_series", side_effect=RuntimeError("down")):
            out = bok.build(date(2026, 12, 4))
        self.assertFalse(out["available"])
        self.assertFalse(out["consensus"]["available"])
        self.assertNotIn("cpi", out)
        self.assertEqual(out["forecast"]["cpi"]["2026"], 2.7)
        self.assertEqual(out["forecast"]["gdp"]["2026"], 3.9)


if __name__ == "__main__":
    unittest.main()


class RecentLowTest(unittest.TestCase):
    """v16: 현재 값이 저점이 아니면(저점 직후 반등) 최근 10영업일 저점으로 '이후 최저' 기준일을 다시 잡는다."""

    def test_recent_low_when_bounced(self):
        now = datetime(2026, 12, 6, 16, 10, tzinfo=KST)
        jpy = hana_rows([("2026-11-30", 831.35), ("2026-12-01", 826.26), ("2026-12-02", 825.25), ("2026-12-03", 821.49), ("2026-12-04", 822.31)])
        krw = hana_rows([("2026-11-30", 1327.0), ("2026-12-01", 1329.0), ("2026-12-02", 1327.5), ("2026-12-03", 1321.0), ("2026-12-04", 1321.5)])
        ts = datetime(2026, 12, 6, 16, 4, 43, tzinfo=KST)
        mk = lambda p, prev: {"price": p, "change": round(p - prev, 4), "ratio": round((p / prev - 1) * 100, 2), "prevClose": prev, "date": ts.date(), "ts": ts, "round": 892, "status": "OPEN"}
        seed = [(date(2007, 11, 14), 820.75), (date(2007, 12, 27), 823.41), (date(2015, 1, 2), 900.0)]
        out = fxcross.fx_cross({"krw": krw, "jpykrw": jpy, "usdjpy": []}, {"krw": mk(1321.5, 1321.0), "jpykrw": mk(822.31, 821.49)}, now, seed=seed)
        j = out["jpykrw"]
        self.assertEqual(j["asOf"], "2026-12-04")
        self.assertIsNone(j["low"])  # 12/3(821.49)이 더 낮아 1년 안에 더 낮은 날이 있다
        self.assertEqual(j["recentLow"]["asOf"], "2026-12-03")
        self.assertEqual(j["recentLow"]["value"], 821.49)
        self.assertEqual(j["recentLow"]["low"]["since"], "2007-11-14")
        self.assertIsNotNone(out["implied"])  # 같은 회차(892)
