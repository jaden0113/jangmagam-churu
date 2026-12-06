import unittest
from datetime import date, datetime, timedelta

import insights as ins


def bars(values, start=date(2025, 1, 1)):
    out, day = [], start
    for v in values:
        while day.weekday() >= 5:
            day += timedelta(days=1)
        out.append((day, float(v)))
        day += timedelta(days=1)
    return out


class Sp200Tests(unittest.TestCase):
    def test_gap_and_streak(self):
        data = bars([100 + i * 0.1 for i in range(260)])
        r = ins.sp200(data)
        self.assertTrue(r["available"])
        self.assertGreater(r["gapPct"], 0)
        self.assertEqual(r["daysAbove"], 60)
        self.assertFalse(r["crossedUp"])

    def test_cross_up_detected(self):
        values = [100.0] * 230 + [90.0] * 29 + [95.0, 120.0]
        r = ins.sp200(bars(values))
        self.assertTrue(r["crossedUp"])
        self.assertLess(r["prevGapPct"], 0)
        self.assertGreater(r["gapPct"], 0)

    def test_too_short(self):
        self.assertFalse(ins.sp200(bars([1] * 50))["available"])


class IntradayTests(unittest.TestCase):
    def rows(self, prev, o, h, l, c):
        return [
            {"date": date(2026, 11, 30), "open": prev, "high": prev, "low": prev, "close": prev},
            {"date": date(2026, 12, 1), "open": o, "high": h, "low": l, "close": c},
        ]

    def test_hynix_dec1(self):
        # 12/1 SK하이닉스: 전일 1,249,000 → 고가 1,329,000, 종가 1,286,000
        r = ins.intraday_gap(self.rows(1249000, 1275000, 1329000, 1236000, 1286000))[0]
        self.assertEqual(r["highPct"], 6.41)
        self.assertEqual(r["closePct"], 2.96)
        self.assertEqual(r["giveBackPp"], 3.44)
        self.assertEqual(r["flag"], "profit_taking")

    def test_fade_and_none_and_rebound(self):
        self.assertEqual(ins.intraday_gap(self.rows(1000, 1000, 1035, 1000, 1010))[0]["flag"], "fade")
        self.assertIsNone(ins.intraday_gap(self.rows(1000, 1000, 1010, 995, 1008))[0]["flag"])
        self.assertEqual(ins.intraday_gap(self.rows(1000, 960, 1000, 940, 985))[0]["flag"], "rebound")

    def test_partial_wording(self):
        rows = self.rows(1000, 1000, 1060, 1000, 1010)
        block = ins.intraday_block({"005930": rows}, date(2026, 12, 1), date(2026, 12, 1))
        self.assertIn("장중 현재가", block["items"]["005930"]["read"])
        block = ins.intraday_block({"005930": rows}, date(2026, 12, 1), None)
        self.assertIn("에 마감", block["items"]["005930"]["read"])


class RatesTests(unittest.TestCase):
    def test_cross_up_and_state(self):
        tnx = bars([4.8, 4.9, 4.923, 5.054])
        r = ins.rates_block({"tnx": tnx}, {"DGS2": {"2025-01-02": 4.74}}, tnx[-1][0])
        u = r["us10y"]
        self.assertEqual(u["state"], "above")
        self.assertEqual(u["lastCrossUp"], tnx[-1][0].isoformat())
        self.assertEqual(u["distanceBp"], 5.4)
        self.assertIn("상향 돌파", u["read"])
        # 날짜가 같은 값끼리만 뺀다: 10년물 1/2(4.9)−2년물 1/2(4.74)=+16bp (10년물 마지막 날 5.054 와 섞지 않는다)
        self.assertEqual(r["spread10s2s"]["bp"], 16)
        self.assertEqual(r["spread10s2s"]["asOf"], "2025-01-02")
        self.assertEqual(r["spread10s2s"]["asOf10y"], r["spread10s2s"]["asOf2y"])
        self.assertFalse(r["fedwatch"]["available"])

    def test_below_and_no_2y(self):
        tnx = bars([4.6, 4.7])
        r = ins.rates_block({"tnx": tnx}, {}, tnx[-1][0])
        self.assertEqual(r["us10y"]["state"], "below")
        self.assertIsNone(r["us2y"])
        self.assertNotIn("spread10s2s", r)

    def test_policy_proxy_is_labelled_not_fedwatch(self):
        tnx = bars([4.6, 4.7])
        r = ins.rates_block({"tnx": tnx}, {"DTB3": {"2025-01-02": 4.21}, "DFF": {"2025-01-02": 3.89}}, tnx[-1][0])
        self.assertIn("FedWatch 확률이 아닌", r["policyProxy"]["note"])
        self.assertEqual(r["policyProxy"]["gapBp"], 32)


class OilTests(unittest.TestCase):
    def test_shock_spread(self):
        wti = bars([80, 80, 80, 80, 80, 82.4, 86.7])
        series = {
            "wti": wti,
            "krw": bars([1300, 1300, 1300, 1300, 1300, 1300, 1312]),
            "dxy": bars([104, 104, 104, 104, 104, 104, 104.4]),
            "tnx": bars([4.8, 4.8, 4.8, 4.8, 4.8, 4.9, 5.05]),
        }
        r = ins.oil_panel(series, wti[-1][0])
        self.assertTrue(r["shock"])
        self.assertEqual(r["spread"], 3)

    def test_quiet(self):
        wti = bars([80, 80.2, 80.1, 80.3, 80.2, 80.4])
        r = ins.oil_panel({"wti": wti}, wti[-1][0])
        self.assertFalse(r["shock"])

    def test_missing_wti(self):
        self.assertFalse(ins.oil_panel({}, date(2026, 12, 1))["available"])


class SemisTests(unittest.TestCase):
    def test_uses_next_kr_day_and_marks_partial(self):
        sox = bars([100 + i for i in range(40)], start=date(2026, 10, 1))
        kr_rows = [
            {"date": d, "open": c, "high": c, "low": c, "close": c}
            for d, c in bars([1000 + i * 3 for i in range(40)], start=date(2026, 10, 2))
        ]
        end = kr_rows[-1]["date"]
        r = ins.semis_sync(sox, {"005930": kr_rows}, end, end)
        self.assertTrue(r["available"])
        latest = r["stocks"]["005930"]["latest"]
        self.assertGreater(latest["krDate"], latest["soxDate"])
        self.assertTrue(r["krPartial"])

    def test_us_session_on_end_date_is_excluded(self):
        sox = bars([100 + i for i in range(40)], start=date(2026, 10, 1))
        end = sox[-1][0]
        kr_rows = [{"date": d, "open": c, "high": c, "low": c, "close": c} for d, c in bars([1000 + i for i in range(40)], start=date(2026, 10, 1))]
        r = ins.semis_sync(sox, {"005930": kr_rows}, end, None)
        self.assertLess(r["soxDate"], end.isoformat())


class FlowTests(unittest.TestCase):
    def test_parse_stock_trend(self):
        rows = ins.parse_stock_trend(
            [
                {"bizdate": "20261201", "foreignerPureBuyQuant": "+3,068,233", "organPureBuyQuant": "-206,008", "individualPureBuyQuant": "-2,697,444", "closePrice": "194,800", "foreignerHoldRatio": "46.04%"},
                {"bizdate": "bad"},
            ]
        )
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["foreign"], 3068233)
        self.assertEqual(rows[0]["institution"], -206008)
        self.assertEqual(rows[0]["foreignRatio"], 46.04)

    def test_parse_index_trend(self):
        r = ins.parse_index_trend({"bizdate": "20261202", "personalValue": "-5,247", "foreignValue": "+8,747", "institutionalValue": "-9,152"})
        self.assertEqual((r["individual"], r["foreign"], r["institution"]), (-5247, 8747, -9152))
        self.assertIsNone(ins.parse_index_trend({"bizdate": "x"}))

    def test_streak(self):
        self.assertEqual(ins.streak_of([-1, 2, 3, 4]), (3, 1))
        self.assertEqual(ins.streak_of([5, -1, -2]), (2, -1))
        self.assertEqual(ins.streak_of([]), (0, 0))

    def test_history_streak_in_market(self):
        hist = {"2026-11-27": {"KOSPI": {"individual": 0, "foreign": 100, "institution": -5}}, "2026-11-30": {"KOSPI": {"individual": 0, "foreign": 50, "institution": -5}}}
        trend = {"KOSPI": {"date": "2026-12-01", "individual": -1, "foreign": 10, "institution": -3}}
        bars_ = {"KOSPI": bars([100, 101], start=date(2026, 11, 30))}
        out = ins.flows_block({}, trend, bars_, hist, date(2026, 12, 1), None)
        m = out["market"]["KOSPI"]
        self.assertEqual(m["foreignStreak"], 3)
        self.assertEqual(m["recordedDays"], 3)
        self.assertEqual(m["institutionSide"], -1)


class TextTests(unittest.TestCase):
    def test_josa(self):
        self.assertEqual(ins.josa("삼성전자", "은/는"), "삼성전자는")
        self.assertEqual(ins.josa("코스피", "과/와"), "코스피와")
        self.assertEqual(ins.josa("코스닥", "이/가"), "코스닥이")
        self.assertEqual(ins.josa("S&P 500", "은/는"), "S&P 500은")
        self.assertEqual(ins.josa("1,329,000원", "을/를"), "1,329,000원을")


def snap_base(**over):
    base = {"date": "2026-12-01", "intraday": {}, "semis": {"available": False}, "rates": {}, "oil": {"available": False}, "flows": {"stocks": {}, "market": {}}, "kr": {}}
    base.update(over)
    return base


def flow_row(name, date_, fq, feok, fstreak, iq, istreak, indiv):
    return {"name": name, "date": date_, "foreign": {"qty": fq, "estEok": feok, "streak": fstreak, "side": 1 if fq > 0 else -1}, "institution": {"qty": iq, "estEok": -1, "streak": istreak, "side": 1 if iq > 0 else -1}, "individual": indiv}


def oil_with(tnx=None, dxy=None, wti=None, asof="2026-12-01"):
    def mv(v, unit):
        return None if v is None else {"asOf": asof, "value": 1, "prev": 1, "d1": v, "d5": 0, "unit": unit}

    return {"available": True, "asOf": asof, "moves": {"tnx": mv(tnx, "bp"), "dxy": mv(dxy, "pct"), "wti": mv(wti, "pct")}}


class FrameworkTests(unittest.TestCase):
    def test_no_data_makes_no_items_and_lists_missing(self):
        r = ins.framework(snap_base(), [], "brief")
        self.assertEqual(r["items"], [])
        self.assertEqual(len(r["missing"]), 5)

    def test_change_fresh_cross_up(self):
        snap = snap_base(rates={"us10y": {"asOf": "2026-12-01", "value": 5.054, "state": "above", "lastCrossUp": "2026-12-01", "lastCrossDown": None, "daysAbove": 1}})
        item = ins.change_item(snap, "brief")
        self.assertEqual(item["category"], "change")
        self.assertIn("5%선을 넘었습니다", item["title"])
        self.assertEqual(item["number"], "10년물 5.054%")
        self.assertIn("12/1", item["asOf"])

    def test_change_hold_then_kospi_fallback(self):
        held = snap_base(rates={"us10y": {"asOf": "2026-12-02", "value": 5.1, "state": "above", "lastCrossUp": "2026-12-01", "lastCrossDown": None, "daysAbove": 2}})
        self.assertIn("유지", ins.change_item(held, "brief")["title"])
        kospi = snap_base(kr={"KOSPI": {"date": "2026-12-01", "pct": 1.21, "streak": 1, "streakDir": 1, "cumPct": 1.21, "partial": False}})
        self.assertEqual(ins.change_item(kospi, "brief")["number"], "코스피 +1.21%")
        streak = snap_base(kr={"KOSPI": {"date": "2026-12-01", "pct": 1.0, "streak": 5, "streakDir": 1, "cumPct": 13.96, "partial": False}})
        self.assertIn("5거래일 연속 상승", ins.change_item(streak, "brief")["title"])

    def test_divergence_prefers_profit_taking_and_cites_gap(self):
        last = {"date": "2026-12-01", "flag": "profit_taking", "highPct": 6.41, "high": 1329000, "closePct": 2.96, "close": 1286000, "giveBackPp": 3.44}
        snap = snap_base(intraday={"items": {"000660": {"name": "SK하이닉스", "latest": last, "partial": False}}}, kr={"KOSPI": {"date": "2026-12-01", "pct": 1.2}, "KOSDAQ": {"date": "2026-12-01", "pct": -1.0}})
        item = ins.divergence_item(snap, "brief")
        self.assertIn("고점에서 크게 밀렸습니다", item["title"])
        self.assertEqual(item["number"], "고가 대비 되돌림 3.44%p")

    def test_divergence_index_vs_foreign_flow(self):
        snap = snap_base(kr={"KOSPI": {"date": "2026-12-01", "pct": 1.2}}, flows={"stocks": {}, "market": {"KOSPI": {"date": "2026-12-01", "foreign": -5000, "provisional": False}}})
        item = ins.divergence_item(snap, "brief")
        self.assertIn("외국인 수급이 반대", item["title"])

    def test_divergence_skips_other_dates_in_brief(self):
        last = {"date": "2026-11-30", "flag": "profit_taking", "highPct": 6, "high": 1, "closePct": 2, "close": 1, "giveBackPp": 4}
        snap = snap_base(intraday={"items": {"000660": {"name": "SK하이닉스", "latest": last, "partial": False}}})
        self.assertIsNone(ins.divergence_item(snap, "brief"))

    def test_risk_all_up_is_off_all_down_on_mixed(self):
        off = ins.risk_item(snap_base(oil=oil_with(13.1, 0.33, 5.2)), "brief")
        self.assertIn("위험 회피", off["title"])
        self.assertEqual(off["number"], "WTI +5.20%")
        on = ins.risk_item(snap_base(oil=oil_with(-5, -0.4, -2)), "brief")
        self.assertIn("위험 선호 쪽", on["title"])
        mixed = ins.risk_item(snap_base(oil=oil_with(8, -0.4, 0.0)), "brief")
        self.assertIn("혼조", mixed["title"])

    def test_risk_needs_two_inputs_and_ignores_missing(self):
        self.assertIsNone(ins.risk_item(snap_base(oil=oil_with(13.1, None, None)), "brief"))
        item = ins.risk_item(snap_base(oil=oil_with(13.1, None, 5.2)), "brief")
        self.assertIn("위험 회피", item["title"])
        self.assertNotIn("달러", item["text"].split("(")[0])

    def test_flows_requires_matching_date_in_brief_but_not_live(self):
        row = flow_row("삼성전자", "2026-11-30", 5140224, 9823, 2, -1067230, 1, -4001612)
        snap = snap_base(flows={"stocks": {"005930": row}, "market": {}})
        self.assertIsNone(ins.flows_item(snap, "brief"))
        self.assertIsNotNone(ins.flows_item(snap, "live"))

    def test_flows_opposite_individual_and_streak(self):
        a = flow_row("SK하이닉스", "2026-12-01", 115734, 1488, 4, -459637, 9, -329826)
        b = flow_row("삼성전자", "2026-12-01", 3068233, 5977, 3, -206008, 2, -2697444)
        item = ins.flows_item(snap_base(flows={"stocks": {"000660": a, "005930": b}, "market": {}}), "brief")
        self.assertIn("삼성전자", item["title"])
        self.assertIn("3일 연속 순매수", item["title"])
        self.assertIn("개인·기관은 반대로 순매도", item["text"])
        self.assertIn("SK하이닉스는 외국인 4일 연속 순매수, 기관 9일 연속 순매도", item["text"])
        self.assertEqual(item["number"], "외국인 약 5,977억원(종가 환산)")

    def test_watch_conditional_on_threshold(self):
        up = [{"when": "12/4(금) 22:30", "name": "미국 고용보고서(NFP)"}]
        snap = snap_base(rates={"us10y": {"asOf": "2026-12-01", "value": 5.054, "state": "above"}})
        item = ins.watch_item(snap, up)
        self.assertIn("5%를 웃돌면", item["text"])
        self.assertEqual(ins.watch_item(snap_base(), up)["category"], "watch")
        self.assertIsNone(ins.watch_item(snap, []))

    def test_framework_order_and_lines(self):
        snap = snap_base(
            rates={"us10y": {"asOf": "2026-12-01", "value": 5.054, "state": "above", "lastCrossUp": "2026-12-01", "lastCrossDown": None, "daysAbove": 1}},
            oil=oil_with(13.1, 0.33, 5.2),
        )
        r = ins.framework(snap, [{"when": "12/4(금) 22:30", "name": "고용보고서"}], "brief")
        self.assertEqual([i["category"] for i in r["items"]], ["change", "risk", "watch"])
        text = "\n".join(ins.insight_lines({**r}))
        self.assertIn("1. **[변화]", text)
        self.assertIn("근거: 10년물 5.054% · 기준 미국 12/1 종가", text)
        self.assertIn("만들지 못한 줄", text)
        self.assertNotIn("매수 추천", text)

    def test_insight_lines_empty(self):
        text = "\n".join(ins.insight_lines({"items": [], "missing": []}))
        self.assertIn("비워 둡니다", text)


class FedImpliedTests(unittest.TestCase):
    def zq(self):
        return {
            "2026-12": [(date(2026, 12, 1), 95.9225)],
            "2027-01": [(date(2026, 12, 1), 95.82)],
        }

    def test_meeting_month_backsolve(self):
        r = ins.fed_implied(self.zq(), 3.89, "2026-11-30", date(2026, 12, 10), date(2026, 12, 2))
        self.assertTrue(r["available"])
        self.assertEqual(r["contracts"][0]["impliedPct"], 4.078)
        self.assertAlmostEqual(r["impliedAfterPct"], 4.154, places=2)
        self.assertEqual(r["hikeProbPct"], 100.0)
        self.assertIn("FedWatch 아님", r["label"])
        self.assertIn("cmegroup.com", r["link"])

    def test_half_priced(self):
        # 이후 평균이 현재보다 12.5bp 높게 반영 → 인상 확률 약 50%
        z = {"2026-12": [(date(2026, 12, 1), 100 - (3.89 * 9 + 4.015 * 22) / 31)]}
        r = ins.fed_implied(z, 3.89, "x", date(2026, 12, 10), date(2026, 12, 2))
        self.assertAlmostEqual(r["hikeProbPct"], 50, delta=1)

    def test_unavailable_paths(self):
        self.assertFalse(ins.fed_implied({}, 3.89, "x", date(2026, 12, 10), date(2026, 12, 2))["available"])
        self.assertIn("DFF", ins.fed_implied(self.zq(), None, None, date(2026, 12, 10), date(2026, 12, 2))["reason"])
        self.assertIn("FOMC", ins.fed_implied(self.zq(), 3.89, "x", None, date(2026, 12, 2))["reason"])

    def test_late_month_meeting_uses_next_month(self):
        r = ins.fed_implied(self.zq(), 3.89, "x", date(2026, 12, 28), date(2026, 12, 2))
        self.assertEqual(r["impliedAfterPct"], 4.18)

    def test_zq_ticker(self):
        self.assertEqual(ins.zq_ticker(2026, 12), "ZQZ26.CBT")
        self.assertEqual(ins.zq_ticker(2027, 1), "ZQF27.CBT")


class ComputeTests(unittest.TestCase):
    def test_compute_with_empty_raw_is_safe(self):
        raw = {"yahoo": {}, "kr": {}, "trends": {}, "indexTrend": {}, "indexBars": {}, "fred": {}, "zq": {}, "errors": ["x"]}
        snap = ins.compute(raw, datetime(2026, 12, 2, 13, 0, tzinfo=ins.KST), {})
        self.assertFalse(snap["oil"]["available"])
        self.assertIsNone(snap["rates"]["us10y"])
        self.assertEqual(snap["framework"]["items"], [])
        self.assertFalse(snap["fedImplied"]["available"])
        self.assertTrue(snap["unavailable"])

    def test_kr_context_streak(self):
        bars_ = {"KOSPI": bars([100, 101, 102, 103, 105], start=date(2026, 11, 24))}
        out = ins.kr_context(bars_, date(2026, 12, 31), None)
        self.assertEqual(out["KOSPI"]["streak"], 4)
        self.assertEqual(out["KOSPI"]["streakDir"], 1)
        self.assertEqual(out["KOSPI"]["cumPct"], 5.0)

    def test_fred_fallback_for_10y(self):
        fred = {"DGS10": {"2026-11-30": 4.9, "2026-12-01": 5.05}}
        r = ins.rates_block({}, fred, date(2026, 12, 2))
        self.assertEqual(r["us10y"]["state"], "above")
        self.assertIn("FRED DGS10", r["us10ySource"])


# ───────────────────────── v11 회귀 테스트 ─────────────────────────
NOW = datetime(2026, 12, 2, 14, 0, tzinfo=ins.KST)  # = 12/2 00:00 ET, 미국 12/1 은 모두 마감


def nrow(stamp, close, o=None, h=None, low=None, chg="1.0"):
    return {"localTradedAt": stamp, "closePrice": str(close), "openPrice": o, "highPrice": h, "lowPrice": low, "fluctuations": chg}


class SpreadSameDateTests(unittest.TestCase):
    """QA v10 #1: 10Y 12/1 5.054 − 2Y 11/30 4.74 = +31bp 는 어느 날짜에도 맞지 않는다. 같은 날짜끼리만 뺀다."""

    def yahoo(self):
        return {"tnx": [(date(2026, 11, 30), 4.923), (date(2026, 12, 1), 5.054)]}

    def test_treasury_same_date_wins_and_matches_official(self):
        treasury = {"2026-11-30": {"10Y": 4.92, "2Y": 4.73}, "2026-12-01": {"10Y": 5.06, "2Y": 4.84}}
        r = ins.rates_block(self.yahoo(), {"DGS2": {"2026-11-30": 4.74}}, date(2026, 12, 2), NOW, None, treasury)
        sp = r["spread10s2s"]
        self.assertEqual(sp["bp"], 22)
        self.assertEqual(sp["asOf"], "2026-12-01")
        self.assertEqual((sp["ten"], sp["two"]), (5.06, 4.84))
        self.assertTrue(sp["sameDate"])
        self.assertIn("12/1", sp["label"])
        self.assertIn("재무부", sp["source"])
        self.assertEqual(r["us2y"]["asOf"], "2026-12-01")
        self.assertEqual(r["us2y"]["value"], 4.84)
        self.assertIn("22bp", sp["read"])
        self.assertNotIn("31", sp["read"])

    def test_without_same_day_2y_uses_latest_common_date_and_says_so(self):
        # 재무부·네이버 모두 없고 FRED 2년물이 11/30 까지만 → 11/30 값끼리: 4.923−4.74 = +18bp(12/1 의 +31 이 아님)
        r = ins.rates_block(self.yahoo(), {"DGS2": {"2026-11-30": 4.74}}, date(2026, 12, 2), NOW, None, None)
        sp = r["spread10s2s"]
        self.assertEqual(sp["asOf"], "2026-11-30")
        self.assertEqual(sp["bp"], 18)
        self.assertIn("11/30", sp["label"])
        self.assertIn("11/30", sp["note"])
        self.assertEqual(r["us10y"]["asOf"], "2026-12-01")  # 10년물 자체는 최신값 그대로

    def test_no_common_date_means_no_spread(self):
        r = ins.rates_block({"tnx": [(date(2026, 12, 1), 5.054), (date(2026, 12, 2), 5.1)]}, {"DGS2": {"2026-11-20": 4.7}}, date(2026, 12, 2), NOW, None, None)
        self.assertNotIn("spread10s2s", r)
        self.assertIsNone(r["us2y"])

    def test_treasury_csv_parse(self):
        text = 'Date,"1 Mo","3 Mo","2 Yr","10 Yr"\n12/01/2026,4.30,4.32,4.84,5.06\n11/30/2026,4.30,4.31,4.73,N/A\nbad,1,2,3,4\n'
        out = ins.parse_treasury_csv(text)
        self.assertEqual(out["2026-12-01"], {"3M": 4.32, "2Y": 4.84, "10Y": 5.06})
        self.assertEqual(out["2026-11-30"], {"3M": 4.31, "2Y": 4.73})

    def test_live_10y_is_labelled_live_not_dated(self):
        live_now = datetime(2026, 12, 2, 23, 30, tzinfo=ins.KST)  # 12/2 09:30 ET, 12/2 봉은 진행 중
        tnx = [(date(2026, 12, 1), 5.054), (date(2026, 12, 2), 5.07)]
        u = ins.rates_block({"tnx": tnx}, {}, date(2026, 12, 3), live_now)["us10y"]
        self.assertTrue(u["live"])
        self.assertEqual(u["liveAt"], "23:30")
        done = ins.rates_block({"tnx": tnx}, {}, date(2026, 12, 3), datetime(2026, 12, 3, 8, 0, tzinfo=ins.KST))["us10y"]
        self.assertFalse(done["live"])
        self.assertIn("실시간 23:30", ins.us_stamp("2026-12-02", "23:30"))


class FinalBarTests(unittest.TestCase):
    """QA v10 #2: '미국 12/1 종가' 로 라벨된 값은 생성 시각이 바뀌어도 같아야 한다."""

    def wti_rows(self):
        return ins.naver_prices.parse_market_rows(
            [
                nrow("2026-12-01T16:00:00-06:00", "86.41", "82.55", "87.09", "82.29", "4.01"),
                nrow("2026-11-30T16:00:00-06:00", "82.40", "83.45", "84.85", "82.28", "-0.68"),
                nrow("2026-11-27T16:00:00-06:00", "83.08", "84.09", "86.0", "82.9", "-0.6"),
            ]
            + [nrow(f"2026-11-{d:02d}T16:00:00-06:00", 80 + d / 10, 80, 81, 79, "0.1") for d in (20, 23, 24, 25)]
        )

    def test_in_progress_row_is_excluded_until_after_close(self):
        rows = self.wti_rows()
        during = datetime(2026, 12, 1, 13, 0, tzinfo=ins.ET)  # 12/1 장중
        after = datetime(2026, 12, 1, 17, 5, tzinfo=ins.ET)
        self.assertEqual(ins.settled_rows(rows, during)[-1]["date"], date(2026, 11, 30))
        self.assertEqual(ins.settled_rows(rows, after)[-1]["date"], date(2026, 12, 1))

    def test_yahoo_in_progress_bar_is_dropped(self):
        bars_ = [(date(2026, 11, 30), 82.4), (date(2026, 12, 1), 86.70)]
        mid = datetime(2026, 12, 1, 12, 0, tzinfo=ins.ET)
        self.assertEqual(ins.final_bars(bars_, mid), [(date(2026, 11, 30), 82.4)])
        late = datetime(2026, 12, 1, 18, 0, tzinfo=ins.ET)
        self.assertEqual(ins.final_bars(bars_, late), bars_)
        # 주말 봉은 날짜 그대로 확정
        self.assertEqual(ins.final_bars([(date(2026, 11, 28), 1.0)], mid), [(date(2026, 11, 28), 1.0)])

    def test_settled_value_does_not_change_between_generations(self):
        rows = self.wti_rows()
        raw1 = {"yahoo": {"wti": [(date(2026, 11, 30), 82.4), (date(2026, 12, 1), 86.70), (date(2026, 12, 2), 85.0)]}, "naver": {"wti": rows}}
        raw2 = {"yahoo": {"wti": [(date(2026, 11, 30), 82.4), (date(2026, 12, 1), 86.30), (date(2026, 12, 2), 88.0)]}, "naver": {"wti": rows}}
        a, _ = ins.settle(raw1, NOW)
        b, _ = ins.settle(raw2, NOW + timedelta(minutes=12))
        self.assertEqual(a["wti"], b["wti"])
        self.assertEqual(a["wti"][-1], (date(2026, 12, 1), 86.41))

    def test_yahoo_fallback_drops_today_bar_so_label_stays_fixed(self):
        base = [(date(2026, 11, 20) + timedelta(days=i), 80.0 + i) for i in range(8)]
        base = [b for b in base if b[0].weekday() < 5]
        raw1 = {"yahoo": {"wti": base + [(date(2026, 12, 1), 86.70), (date(2026, 12, 2), 85.0)]}, "naver": {}}
        raw2 = {"yahoo": {"wti": base + [(date(2026, 12, 1), 86.70), (date(2026, 12, 2), 90.0)]}, "naver": {}}
        mid = datetime(2026, 12, 2, 12, 0, tzinfo=ins.ET)  # 12/2 장중: 12/2 봉 제외
        a, _ = ins.settle(raw1, mid)
        b, _ = ins.settle(raw2, mid)
        self.assertEqual(a["wti"], b["wti"])
        self.assertEqual(a["wti"][-1][0], date(2026, 12, 1))

    def test_stale_naver_brent_falls_back_to_yahoo(self):
        flat = [nrow(f"2026-11-{d:02d}T23:00:00Z", 95.66, 95.0, 96.0, 94.0, "0.2") for d in (20, 23, 24, 25, 26)]
        flat += [nrow("2026-12-01T23:00:00Z", 95.66, 95.66, 95.66, 95.66, "0.00")]
        rows = ins.naver_prices.parse_market_rows(flat)
        self.assertTrue(rows[-1]["flat"])
        self.assertFalse(ins.rows_reliable(rows))
        yahoo_brent = [(date(2026, 11, 20) + timedelta(days=i), 90.0 + i) for i in range(12) if (date(2026, 11, 20) + timedelta(days=i)).weekday() < 5]
        series, meta = ins.settle({"yahoo": {"brent": yahoo_brent}, "naver": {"brent": rows}}, NOW)
        self.assertIn("Yahoo", meta["brent"]["source"])
        self.assertEqual(series["brent"][-1], yahoo_brent[-1])


class KrwBasisTests(unittest.TestCase):
    """QA v10 #3: 원/달러 등락은 서울 하나은행 고시의 직전 행 기준(12/2 −0.29%), 야후 UTC 일봉 기준이 아니다."""

    def rows(self):
        return ins.naver_prices.parse_market_rows(
            [{"localTradedAt": f"2026-11-{d:02d}", "closePrice": "1,32%d.00" % (d % 10), "fluctuations": "1"} for d in (20, 23, 24, 25, 26)]
            + [
                {"localTradedAt": "2026-11-30", "closePrice": "1,327.00"},
                {"localTradedAt": "2026-12-01", "closePrice": "1,329.00"},
                {"localTradedAt": "2026-12-02", "closePrice": "1,325.20"},
            ]
        )

    def test_comma_prices_parse_and_sign_follows_hana(self):
        rows = self.rows()
        self.assertEqual(rows[-1]["close"], 1325.2)
        series, meta = ins.settle({"yahoo": {"krw": [(date(2026, 12, 1), 1323.98), (date(2026, 12, 2), 1325.5)]}, "naver": {"krw": rows}}, NOW)
        self.assertEqual(series["krw"][-1], (date(2026, 12, 2), 1325.2))
        self.assertTrue(meta["krw"]["live"])  # 12/2 행은 장중 고시
        self.assertIn("하나은행", meta["krw"]["source"])
        m = ins.move_summary(series["krw"])
        self.assertEqual(m["d1"], -0.29)  # Yahoo 기준이었다면 +0.11 이던 부호
        self.assertEqual(ins.r2(ins.ret_on(series["krw"], date(2026, 12, 1))), 0.15)  # 12/1 하나은행 +0.15%

    def test_oil_panel_carries_krw_source_and_live(self):
        rows = self.rows()
        series, meta = ins.settle({"yahoo": {}, "naver": {"krw": rows, "wti": TestWtiRows.rows()}}, NOW)
        panel = ins.oil_panel(series, date(2026, 12, 2), meta)
        self.assertTrue(panel["moves"]["krw"]["live"])
        self.assertIn("하나은행", panel["moves"]["krw"]["source"])
        self.assertFalse(panel["moves"]["wti"]["live"])
        self.assertEqual(panel["asOf"], "2026-12-01")


class TestWtiRows:
    @staticmethod
    def rows():
        return ins.naver_prices.parse_market_rows(
            [nrow(f"2026-11-{d:02d}T16:00:00-06:00", 80 + d / 10, 80, 81, 79, "0.1") for d in (20, 23, 24, 25, 26)]
            + [nrow("2026-11-30T16:00:00-06:00", "82.40", "83", "85", "82", "-0.68"), nrow("2026-12-01T16:00:00-06:00", "86.41", "82.55", "87.09", "82.29", "4.01")]
        )


class FedDistributionTests(unittest.TestCase):
    """QA v10 #6: '25bp ~100%' 대신 25bp/50bp 분포와 기대 변화폭."""

    def test_distribution_splits_adjacent_steps(self):
        out = ins.rate_distribution(26.8)
        self.assertEqual(out, [{"bp": 25, "pct": 93}, {"bp": 50, "pct": 7}])
        self.assertEqual(sum(o["pct"] for o in out), 100)
        self.assertEqual(ins.rate_distribution(12.5), [{"bp": 0, "pct": 50}, {"bp": 25, "pct": 50}])
        self.assertEqual(ins.rate_distribution(-30), [{"bp": -25, "pct": 80}, {"bp": -50, "pct": 20}])
        self.assertEqual(ins.rate_distribution(0), [{"bp": 0, "pct": 100}])
        self.assertIn("25bp 인상 약 93%", ins.distribution_text(out))

    def test_fed_implied_uses_dated_contracts_and_gives_distribution(self):
        zq = {"2026-12": [(date(2026, 12, 1), 95.9225)], "2027-01": [(date(2026, 12, 1), 95.665)]}
        r = ins.fed_implied(zq, 3.89, "2026-11-30", date(2026, 12, 10), date(2026, 12, 2))
        self.assertTrue(r["available"])
        self.assertEqual(r["contracts"][0]["asOf"], "2026-12-01")
        self.assertGreater(r["deltaBp"], 25)
        self.assertEqual([o["bp"] for o in r["outcomes"]], [25, 50])
        self.assertEqual(r["hikeProbPct"], 100)
        self.assertEqual(r["expectedBp"], round(r["deltaBp"]))
        self.assertIn("50bp 인상", r["read"])
        self.assertIn("FedWatch 아님", r["read"])
        self.assertNotIn("100%로 제한", r["note"])

    def test_futures_in_progress_bar_not_used_for_dated_label(self):
        mid = datetime(2026, 12, 2, 11, 0, tzinfo=ins.ET)
        bars_ = [(date(2026, 12, 1), 95.9225), (date(2026, 12, 2), 95.92)]
        self.assertEqual(ins.final_bars(bars_, mid, (17, 30)), [(date(2026, 12, 1), 95.9225)])


class RiskWithEquitiesTests(unittest.TestCase):
    """QA v10 #4: 주식이 크게 오른 날 '위험 회피' 단정 금지. 엇갈리면 '혼조'."""

    EQ_UP = {"available": True, "direction": "up", "items": {
        "spx": {"name": "S&P 500", "d1": 0.81, "asOf": "2026-12-01", "market": "us"},
        "nasdaq": {"name": "나스닥", "d1": 1.31, "asOf": "2026-12-01", "market": "us"},
        "sox": {"name": "필라델피아 반도체", "d1": 4.71, "asOf": "2026-12-01", "market": "us"},
        "kospi": {"name": "코스피", "d1": 1.2, "asOf": "2026-12-02", "market": "kr", "partial": True}}}

    def test_macro_off_but_equities_up_is_mixed(self):
        item = ins.risk_item(snap_base(oil=oil_with(13.1, 0.33, 4.87), equities=self.EQ_UP), "brief")
        self.assertIn("혼조", item["title"])
        self.assertNotIn("위험 회피 쪽입니다", item["title"])
        self.assertIn("S&P 500 +0.81%", item["text"])
        self.assertIn("코스피 +1.20%", item["text"])
        self.assertIn("위험자산에 부담", item["text"])
        self.assertIn("코스피", item["asOf"])
        self.assertEqual(item["tone"], "info")

    def test_all_agree(self):
        down_eq = {**self.EQ_UP, "direction": "down", "items": {k: {**v, "d1": -abs(v["d1"])} for k, v in self.EQ_UP["items"].items()}}
        off = ins.risk_item(snap_base(oil=oil_with(13.1, 0.33, 4.87), equities=down_eq), "brief")
        self.assertEqual(off["title"], "위험 회피 쪽입니다")
        on = ins.risk_item(snap_base(oil=oil_with(-5, -0.4, -2), equities=self.EQ_UP), "brief")
        self.assertEqual(on["title"], "위험 선호 쪽입니다")
        disagree = ins.risk_item(snap_base(oil=oil_with(-5, -0.4, -2), equities=down_eq), "brief")
        self.assertIn("혼조", disagree["title"])

    def test_without_equities_title_states_scope(self):
        item = ins.risk_item(snap_base(oil=oil_with(13.1, 0.33, 4.87)), "brief")
        self.assertTrue(item["title"].startswith("금리·달러·유가 기준으로는"))
        self.assertIn("주식 지표는 받지 못해", item["text"])

    def test_equities_block_direction_and_missing(self):
        settled = {"spx": bars([100, 100.81], start=date(2026, 11, 30)), "nasdaq": bars([100, 101.31], start=date(2026, 11, 30)), "sox": bars([100, 94], start=date(2026, 11, 30))}
        eq = ins.equities_block(settled, {}, date(2026, 12, 1))
        self.assertTrue(eq["available"])
        self.assertEqual(eq["direction"], "mixed")
        only_one = ins.equities_block({"spx": settled["spx"]}, {}, date(2026, 12, 1))
        self.assertFalse(only_one["available"])
        up = ins.equities_block({"spx": settled["spx"], "nasdaq": settled["nasdaq"]}, {"KOSPI": {"pct": 1.2, "date": "2026-12-02", "partial": True}}, date(2026, 12, 2))
        self.assertEqual(up["direction"], "up")
        self.assertTrue(up["items"]["kospi"]["partial"])


class WordingTests(unittest.TestCase):
    def test_particles_for_latin_acronyms(self):
        self.assertEqual(ins.josa("ISM 서비스업 PMI", "과/와"), "ISM 서비스업 PMI와")
        self.assertEqual(ins.josa("ISM 제조업 PMI", "과/와"), "ISM 제조업 PMI와")
        self.assertEqual(ins.josa("ISM", "과/와"), "ISM과")  # 엠 → 받침
        self.assertEqual(ins.josa("CPI", "과/와"), "CPI와")
        self.assertEqual(ins.josa("FOMC", "은/는"), "FOMC는")  # 씨 → 받침 없음
        self.assertEqual(ins.josa("고용보고서", "과/와"), "고용보고서와")
        self.assertEqual(ins.josa("PPI", "이/가"), "PPI가")

    def test_watch_title_uses_correct_particle(self):
        snap = snap_base(rates={"us10y": {"asOf": "2026-12-01", "value": 5.054, "state": "above"}})
        up = [{"when": "12/4(금) 00:00", "name": "ISM 서비스업 PMI", "iso": "2026-12-04T00:00:00+09:00"}]
        self.assertEqual(ins.watch_item(snap, up)["title"], "ISM 서비스업 PMI와 10년물 5%")
        up = [{"when": "12/4(금) 22:30", "name": "고용보고서", "iso": "x"}]
        self.assertEqual(ins.watch_item(snap, up)["title"], "고용보고서와 10년물 5%")
        up = [{"when": "12/4(금) 22:30", "name": "ISM 제조업 PMI", "iso": "x"}]
        self.assertEqual(ins.watch_item(snap, up)["title"], "ISM 제조업 PMI와 10년물 5%")

    def test_public_text_has_no_env_var_names(self):
        raw = {"yahoo": {}, "kr": {}, "trends": {}, "indexTrend": {}, "indexBars": {}, "fred": {}, "zq": {}, "errors": []}
        snap = ins.compute(raw, NOW, {})
        import json

        blob = json.dumps(snap, ensure_ascii=False) + json.dumps(ins.UNAVAILABLE, ensure_ascii=False)
        for word in ("KRX_ID", "KRX_PW", "_PW", "PASSWORD", "TOKEN", "API_KEY"):
            self.assertNotIn(word, blob)


class HanaLiveNoRoundingTests(unittest.TestCase):
    """QA v11 FYI: 1,324.60 을 원 단위로 반올림(1,324)해 계산하면 −0.38%, 하나은행 고시 그대로면 −0.33%."""

    LIVE = {"exchangeInfo": {"localTradedAt": "2026-12-02T14:26:00+09:00", "closePrice": "1,324.60", "fluctuations": "-4.40", "fluctuationsRatio": "-0.33", "degreeCount": 301, "marketStatus": "OPEN"}}

    def rows(self):
        return ins.naver_prices.parse_market_rows(
            [{"localTradedAt": f"2026-11-{d:02d}", "closePrice": "1,33%d.00" % (d % 10)} for d in (20, 23, 24, 25, 26)]
            + [{"localTradedAt": "2026-11-30", "closePrice": "1,327.00"}, {"localTradedAt": "2026-12-01", "closePrice": "1,329.00"}, {"localTradedAt": "2026-12-02", "closePrice": "1,324.00"}]
        )

    def test_parse_live_keeps_decimals_and_prev_close(self):
        live = ins.naver_prices.parse_fx_live(self.LIVE)
        self.assertEqual((live["price"], live["change"], live["ratio"], live["prevClose"]), (1324.6, -4.4, -0.33, 1329.0))
        self.assertEqual(live["date"], date(2026, 12, 2))
        self.assertEqual(live["round"], 301)
        self.assertIsNone(ins.naver_prices.parse_fx_live({"exchangeInfo": {"closePrice": "x"}}))
        self.assertIsNone(ins.naver_prices.parse_fx_live("nope"))

    def test_rounding_first_would_give_minus_038(self):
        # 회귀 기준: 반올림 후 계산하면 다른 값이 나온다는 것을 고정해 둔다
        self.assertEqual(ins.r2(ins.pct(1324.0, 1329.0)), -0.38)
        self.assertEqual(ins.r2(ins.pct(1324.6, 1329.0)), -0.33)

    def test_oil_panel_uses_unrounded_live_value_and_hana_ratio(self):
        live = ins.naver_prices.parse_fx_live(self.LIVE)
        series, meta = ins.settle({"yahoo": {}, "naver": {"krw": self.rows(), "wti": TestWtiRows.rows()}, "naverLive": {"krw": live}}, NOW)
        self.assertEqual(series["krw"][-1], (date(2026, 12, 2), 1324.6))  # 목록의 1,324.00 을 현재 고시로 덮어씀
        panel = ins.oil_panel(series, date(2026, 12, 2), meta)
        krw = panel["moves"]["krw"]
        self.assertEqual(krw["value"], 1324.6)
        self.assertEqual(krw["d1"], -0.33)
        self.assertEqual(krw["change"], -4.4)
        self.assertEqual(krw["round"], 301)
        self.assertTrue(krw["live"])

    def test_without_live_falls_back_to_unrounded_series(self):
        series, meta = ins.settle({"yahoo": {}, "naver": {"krw": self.rows(), "wti": TestWtiRows.rows()}}, NOW)
        m = ins.oil_panel(series, date(2026, 12, 2), meta)["moves"]["krw"]
        self.assertEqual(m["value"], 1324.0)
        self.assertNotIn("change", m)

    def test_live_ratio_ignored_when_prev_close_differs(self):
        live = ins.naver_prices.parse_fx_live({"exchangeInfo": {**self.LIVE["exchangeInfo"], "fluctuations": "-9.00", "fluctuationsRatio": "-0.68"}})
        series, meta = ins.settle({"yahoo": {}, "naver": {"krw": self.rows(), "wti": TestWtiRows.rows()}, "naverLive": {"krw": live}}, NOW)
        m = ins.oil_panel(series, date(2026, 12, 2), meta)["moves"]["krw"]
        self.assertEqual(m["d1"], -0.33)  # 계열 기준 계산값(1,324.60 vs 1,329.00)을 유지


class FxBusinessDayTests(unittest.TestCase):
    """v13: 하나은행 고시는 영업일 단위라 자정 뒤에도 같은 영업일의 회차가 이어진다. 목록과 현재 고시를 섞어 값이 어긋나면 안 된다."""

    def rows(self, last=1326.40):
        return [(date(2026, 11, 30), 1327.0), (date(2026, 12, 1), 1329.0), (date(2026, 12, 2), last)]

    def live(self, at, price, change, ratio):
        return ins.naver_prices.parse_fx_live({"exchangeInfo": {"localTradedAt": at, "closePrice": price, "fluctuations": change, "fluctuationsRatio": ratio, "degreeCount": 680, "marketStatus": "OPEN"}})

    def test_after_midnight_same_business_day_replaces_last_row(self):
        rows, info = ins.naver_prices.attach_fx_live(self.rows(), self.live("2026-12-03T00:15:30+09:00", "1,326.70", "-2.30", "-0.17"))
        self.assertEqual(len(rows), 3)
        self.assertEqual(rows[-1], (date(2026, 12, 2), 1326.7))
        self.assertEqual((info["date"], info["price"], info["change"], info["ratio"], info["prevClose"], info["matched"]), (date(2026, 12, 2), 1326.7, -2.3, -0.17, 1329.0, True))

    def test_new_business_day_appends_one_row(self):
        rows, info = ins.naver_prices.attach_fx_live(self.rows(1326.5), self.live("2026-12-03T09:01:00+09:00", "1,327.40", "0.90", "0.07"))
        self.assertEqual(rows[-2:], [(date(2026, 12, 2), 1326.5), (date(2026, 12, 3), 1327.4)])
        self.assertEqual(info["date"], date(2026, 12, 3))

    def test_unmatched_prev_flagged_and_change_kept(self):
        rows, info = ins.naver_prices.attach_fx_live(self.rows(), self.live("2026-12-03T00:15:30+09:00", "1,326.70", "-9.00", "-0.68"))
        self.assertFalse(info["matched"])
        self.assertEqual(len(rows), 3)

    def test_no_live_keeps_rows(self):
        rows, info = ins.naver_prices.attach_fx_live(self.rows(), None)
        self.assertEqual(rows, self.rows())
        self.assertIsNone(info)

    def test_settle_after_midnight_panel_matches_hana(self):
        raw = {"yahoo": {}, "naver": {"krw": [{"date": d, "close": c} for d, c in self.rows() + [(date(2026, 11, 27), 1337.5), (date(2026, 11, 26), 1344.0), (date(2026, 11, 25), 1345.5)]]}, "naverLive": {"krw": self.live("2026-12-03T00:15:30+09:00", "1,326.70", "-2.30", "-0.17")}}
        raw["naver"]["krw"].sort(key=lambda r: r["date"])
        raw["naver"]["wti"] = TestWtiRows.rows()
        now = datetime(2026, 12, 3, 0, 20, tzinfo=ins.KST)
        series, meta = ins.settle(raw, now)
        panel = ins.oil_panel(series, date(2026, 12, 2), meta)["moves"]["krw"]
        self.assertEqual((panel["value"], panel["prev"], panel["d1"], panel["change"]), (1326.7, 1329.0, -0.17, -2.3))
        self.assertTrue(panel["live"])  # 고시회차가 이어지는 중(OPEN)


class FxBriefCheckTests(unittest.TestCase):
    """브리프에 저장된 원/달러를 하나은행 고시 일별 계열과 대조한다. 다음 영업일 행이 생기기 전(마지막 행)은 잠정이라 고치지 않는다."""

    ROWS = [(date(2026, 11, 27), 1337.5), (date(2026, 11, 30), 1327.0), (date(2026, 12, 1), 1329.0), (date(2026, 12, 2), 1326.6)]

    def quotes(self, close, prev):
        return [{"ticker": "KRW=X", "close": close, "prevClose": prev}]

    def test_pending_for_last_row(self):
        import verify_close as vc
        self.assertEqual(vc.check_fx(self.quotes(1328.7, 1329.0), self.ROWS, date(2026, 12, 2))["state"], "pending")

    def test_final_row_mismatch_and_ok(self):
        import verify_close as vc
        bad = vc.check_fx(self.quotes(1326.76, 1331.47), self.ROWS, date(2026, 12, 1))  # 야후 값으로 만든 12/1 브리프
        self.assertEqual(bad["state"], "mismatch")
        self.assertEqual((bad["naverClose"], bad["naverPrevClose"]), (1329.0, 1327.0))
        self.assertEqual(vc.check_fx(self.quotes(1329.0, 1327.0), self.ROWS, date(2026, 12, 1))["state"], "ok")

    def test_none_and_unavailable(self):
        import verify_close as vc
        self.assertEqual(vc.check_fx([{"ticker": "^KS11"}], self.ROWS, date(2026, 12, 1))["state"], "none")
        self.assertEqual(vc.check_fx(self.quotes(1, 1), self.ROWS, date(2026, 10, 1))["state"], "unavailable")
        self.assertEqual(vc.check_fx(self.quotes(1, 1), self.ROWS, date(2026, 11, 27))["state"], "unavailable")  # 목록 첫 행은 전일이 없다


class BriefUsCapTests(unittest.TestCase):
    """브리핑 안의 인사이트는 본문과 같은 기준의 숫자만 쓴다(미국은 D 전날까지 마감 봉, 실시간·장중 값 금지)."""

    def raw(self):
        d = lambda m, dd: date(2026, m, dd)
        tnx = [(d(11, 30), 4.923), (d(12, 1), 5.054), (d(12, 2), 5.060)]
        return {
            "yahoo": {"tnx": tnx, "spx": [(d(12, 1), 7404.2), (d(12, 2), 7389.96)], "krw": [(d(12, 2), 1327.0)]},
            "zq": {"2026-12": [(d(12, 1), 95.0), (d(12, 2), 95.1)]},
            "naver": {"wti": [{"date": d(12, 1), "close": 86.4}, {"date": d(12, 2), "close": 87.0}], "krw": [{"date": d(12, 2), "close": 1327.5}]},
            "treasury": {"2026-12-01": {"10Y": 5.05}, "2026-12-02": {"10Y": 5.07}},
            "fred": {"DGS10": {"2026-12-01": 5.05, "2026-12-02": 5.07}, "DFF": {"2026-12-02": 3.64}},
            "kr": {"005930": []},
            "errors": [],
        }

    def test_cap_keeps_us_before_target_and_kr_data(self):
        capped = ins.cap_us_sessions(self.raw(), date(2026, 12, 2))
        self.assertEqual(capped["yahoo"]["tnx"][-1][0], date(2026, 12, 1))
        self.assertEqual(capped["yahoo"]["spx"][-1][0], date(2026, 12, 1))
        self.assertEqual(capped["yahoo"]["krw"][-1][0], date(2026, 12, 2))  # 원/달러는 한국 기준 날짜 D 까지
        self.assertEqual(capped["zq"]["2026-12"][-1][0], date(2026, 12, 1))
        self.assertEqual(capped["naver"]["wti"][-1]["date"], date(2026, 12, 1))
        self.assertEqual(capped["naver"]["krw"][-1]["date"], date(2026, 12, 2))
        self.assertEqual(sorted(capped["treasury"]), ["2026-12-01"])
        self.assertEqual(sorted(capped["fred"]["DGS10"]), ["2026-12-01"])
        self.assertIn("2026-12-02", capped["fred"]["DFF"])

    def test_original_raw_untouched(self):
        raw = self.raw()
        ins.cap_us_sessions(raw, date(2026, 12, 2))
        self.assertEqual(len(raw["yahoo"]["tnx"]), 3)

    def test_rates_block_ten_year_is_closed_bar_not_live(self):
        capped = ins.cap_us_sessions(self.raw(), date(2026, 12, 2))
        now = datetime(2026, 12, 3, 0, 40, tzinfo=ins.KST)  # 미국 12/2 정규장 진행 중에 다시 만든 경우
        block = ins.rates_block(capped["yahoo"], capped["fred"], date(2026, 12, 2), now, capped["naver"], capped["treasury"])
        self.assertEqual(block["us10y"]["asOf"], "2026-12-01")
        self.assertEqual(block["us10y"]["value"], 5.054)
        self.assertFalse(block["us10y"]["live"])
        # 같은 시각의 비교: 제한 없이 쓰면 12/2 장중 값(5.060 실시간)이 들어간다 — 이게 QA v13 에서 본 문제
        raw = self.raw()
        loose = ins.rates_block(raw["yahoo"], raw["fred"], date(2026, 12, 2), now, raw["naver"], raw["treasury"])
        self.assertTrue(loose["us10y"]["live"])
        self.assertEqual(loose["us10y"]["value"], 5.06)


if __name__ == "__main__":
    unittest.main()
