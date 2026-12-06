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
