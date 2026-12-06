import unittest
from datetime import date

from generate import (
    abs_pct_text,
    both_word,
    change_phrase,
    release_when,
    build_title,
    dround,
    fmt_signed,
    parse_ics_events,
    present_quote,
    unfold_ics,
)


SAMPLE = {
    "KS11": (4915.680176, 4711.209961),
    "KQ11": (708.989990, 655.710022),
    "005930": (179100.0, 171300.0),
    "000660": (1110000.0, 1053000.0),
    "KRW": (1343.530029, 1342.969971),
    "GSPC": (7297.490234, 7182.779785),
    "IXIC": (24129.500000, 23585.800781),
    "SOX": (9186.709961, 8774.860352),
    "TNX": (4.936, 4.848),
}


class FormatTests(unittest.TestCase):
    def test_sample_table_matches_yahoo_closes(self):
        expectations = {
            "KS11": ("+204.47", "+4.34%"),
            "KQ11": ("+53.28", "+8.13%"),
            "005930": ("+7,800원", "+4.55%"),
            "000660": ("+57,000원", "+5.41%"),
            "KRW": ("+0.56원", "+0.04%"),
            "GSPC": ("+114.71", "+1.60%"),
            "IXIC": ("+543.70", "+2.31%"),
            "SOX": ("+411.85", "+4.69%"),
            "TNX": ("+8.8bp", "+8.8bp"),
        }
        from generate import ASSET_BY_ID

        for asset_id, (change_text, pct_text) in expectations.items():
            spec = ASSET_BY_ID[asset_id]
            close, prev = SAMPLE[asset_id]
            quote = present_quote(
                spec,
                (date(2026, 11, 27), close),
                (date(2026, 11, 26) if asset_id not in {"GSPC", "IXIC", "SOX", "TNX"} else date(2026, 11, 25), prev),
                [
                    (date(2026, 11, 20), prev),
                    (date(2026, 11, 26), prev),
                    (date(2026, 11, 27), close),
                ],
            )
            self.assertEqual(quote["changeText"], change_text, asset_id)
            self.assertEqual(quote["changePctText"], pct_text, asset_id)

    def test_title_uses_rounded_kospi_move(self):
        kospi = {"changePct": dround((4915.680176 - 4711.209961) / 4711.209961 * 100, 2), "closeText": "4,915.68"}
        samsung = {"closeText": "179,100원"}
        title = build_title(date(2026, 11, 27), kospi, samsung)
        self.assertEqual(title, "11월 27일 마감 — 코스피 4.34% 상승, 삼성전자 179,100원")

    def test_signed_flat_and_down(self):
        self.assertEqual(fmt_signed(-1.2, 1, "%"), "-1.2%")
        self.assertEqual(fmt_signed(0, 2, "%"), "0.00%")

    def test_ics_unfold_and_next_event(self):
        text = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Consumer Price Index\nDTSTART;TZID=US-Eastern:20261210T083000\nEND:VEVENT\nEND:VCALENDAR\n"
        events = parse_ics_events(text)
        self.assertEqual(events[0]["SUMMARY"], "Consumer Price Index")
        self.assertIn("DTSTART;TZID=US-Eastern", events[0])
        folded = unfold_ics("SUMMARY:Consumer \n Price Index\n")
        self.assertEqual(folded[0], "SUMMARY:Consumer Price Index")

    def _quote(self, asset_id, close, prev, day=date(2026, 11, 27), prev_day=date(2026, 11, 26)):
        from generate import ASSET_BY_ID

        return present_quote(ASSET_BY_ID[asset_id], (day, close), (prev_day, prev), [(prev_day, prev), (day, close)])

    def test_arrows_follow_korean_convention_text(self):
        up = self._quote("KS11", 4915.680176, 4711.209961)
        down = self._quote("KS11", 4700.0, 4711.21)
        flat = self._quote("KS11", 4711.21, 4711.21)
        self.assertEqual(abs_pct_text(up), "▲4.34%")
        self.assertEqual(abs_pct_text(down), "▼0.24%")
        self.assertTrue(abs_pct_text(flat).startswith("―"))
        self.assertEqual(change_phrase(up), "▲204.47포인트 (+4.34%)")
        self.assertEqual(change_phrase(down), "▼11.21포인트 (-0.24%)")

    def test_yield_uses_bp(self):
        bond = self._quote("TNX", 4.936, 4.848)
        self.assertEqual(abs_pct_text(bond), "▲8.8bp")
        self.assertEqual(change_phrase(bond), "▲8.8bp")

    def test_both_word(self):
        up = self._quote("KS11", 4915.68, 4711.21)
        down = self._quote("KQ11", 600.0, 655.71)
        self.assertEqual(both_word(up, up), "둘 다 올랐습니다")
        self.assertEqual(both_word(down, down), "둘 다 내렸습니다")
        self.assertEqual(both_word(up, down), "방향이 엇갈렸습니다")

    def test_release_time_converts_to_korea(self):
        winter = {"name": "CPI", "date": "2026-12-10", "time": "08:30"}
        summer = {"name": "CPI", "date": "2026-07-14", "time": "08:30"}
        self.assertEqual(release_when(winter), ("12/10(목) 22:30", "미국 08:30 ET"))
        self.assertEqual(release_when(summer), ("7/14(화) 21:30", "미국 08:30 ET"))


if __name__ == "__main__":
    unittest.main()


class UsSessionRuleTests(unittest.TestCase):
    """브리핑(재생성 포함)은 장중 봉을 쓰지 않는다: 미국은 브리핑 날짜 D 의 전날까지의 완결 일봉만(고정 규칙)."""

    def test_limit_is_previous_calendar_day(self):
        import insights as ins
        self.assertEqual(ins.us_session_limit(date(2026, 12, 2)), date(2026, 12, 1))
        self.assertEqual(ins.us_session_limit(date(2026, 11, 30)), date(2026, 11, 29))  # 월요일 브리핑 → 금요일 봉이 마지막

    def test_us_bars_drop_same_day_partial_bar(self):
        from generate import us_bars_for_brief
        bars = [(date(2026, 11, 30), 7344.73), (date(2026, 12, 1), 7404.20), (date(2026, 12, 2), 7389.96)]  # 마지막은 12/2 장중 부분 봉
        out = us_bars_for_brief(bars, date(2026, 12, 2))
        self.assertEqual(out[-1], (date(2026, 12, 1), 7404.20))
        self.assertEqual(len(us_bars_for_brief(bars + [(date(2026, 12, 3), 1.0)], date(2026, 12, 2))), 2)  # 나중에 만들어도 같음

    def test_regeneration_time_does_not_change_us_values(self):
        from generate import us_bars_for_brief
        at_1630 = [(date(2026, 11, 30), 1.0), (date(2026, 12, 1), 2.0)]
        next_morning = at_1630 + [(date(2026, 12, 2), 3.0)]  # 12/3 아침에 다시 만들면 12/2 완결 봉이 생겨 있다
        self.assertEqual(us_bars_for_brief(at_1630, date(2026, 12, 2)), us_bars_for_brief(next_morning, date(2026, 12, 2)))


class FxPendingLabelTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import generate as gen
        cls.gen = gen

    """v16.1: fx.final=false 인 브리프는 원/달러 옆과 인사이트 근거에 '잠정'이 붙는다."""

    def tearDown(self):
        self.gen.PRICE_SOURCE["fxNaver"] = False
        self.gen.PRICE_SOURCE["fx"] = None

    def test_pending_adds_label_final_omits_it(self):
        self.gen.PRICE_SOURCE["fxNaver"] = True
        self.gen.PRICE_SOURCE["fx"] = {"final": False, "asOf": "2026-12-04"}
        self.assertTrue(self.gen.fx_pending())
        def q(name, close, pct, kind="index", **extra):
            return {"name": name, "kind": kind, "closeText": close, "changePct": pct, "changePctText": f"{pct:+.2f}%", **extra}
        quotes = {
            "KS11": q("코스피", "5,241.55", -5.01),
            "KQ11": q("코스닥", "711.39", -5.92),
            "005930": q("삼성전자", "190,900원", -4.55),
            "000660": q("SK하이닉스", "1,268,000원", -4.80),
            "KRW": q("원/달러 환율", "1,322.40원", 0.11, kind="fx", change=1.4, prevDate="2026-12-03", date="2026-12-04"),
            "GSPC": q("S&P 500", "7,401.26", 0.06, date="2026-12-03", prevDate="2026-12-02"),
            "IXIC": q("나스닥", "1", 0.34, date="2026-12-03"),
            "SOX": q("SOX", "1", 3.90, date="2026-12-03"),
            "TNX": q("미 10년물", "5.076%", 0, kind="yield", change=0, prevDate="2026-12-02", prevCloseText="5.076%"),
        }
        # build_summary 가 필요한 필드가 더 있을 수 있어, 요약 한 줄만 직접 조합하는 함수를 쓴다
        line = self.gen.build_summary(__import__("datetime").date(2026, 12, 4), quotes)[2]
        self.assertIn("원/달러 1,322.40원 · 잠정", line)
        self.gen.PRICE_SOURCE["fx"] = {"final": True, "asOf": "2026-12-05"}
        line2 = self.gen.build_summary(__import__("datetime").date(2026, 12, 4), quotes)[2]
        self.assertIn("원/달러 1,322.40원", line2)
        self.assertNotIn("잠정", line2)

    def test_tag_insight_fx_only_when_pending_and_mentions_krw(self):
        self.gen.PRICE_SOURCE["fxNaver"] = True
        self.gen.PRICE_SOURCE["fx"] = {"final": False}
        lines = [
            "   - 근거: 원/달러 +0.11% · 기준 한국 12/4 고시",
            "   - 근거: 10년물 5.076% · 기준 미국 12/3 종가",
            "   - 근거: 원/달러 1,321.00원 · 잠정",
        ]
        out = self.gen.tag_insight_fx(lines)
        self.assertTrue(out[0].endswith(" · 잠정"))
        self.assertEqual(out[1], lines[1])
        self.assertEqual(out[2], lines[2])
        self.gen.PRICE_SOURCE["fx"] = {"final": True}
        self.assertEqual(self.gen.tag_insight_fx(lines), lines)
