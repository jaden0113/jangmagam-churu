import json
import unittest
from datetime import date
from pathlib import Path

import market_calendar as mc
from datetime import datetime
from zoneinfo import ZoneInfo

import future

# 한국거래소 공지(휴장 17일)와 일치해야 하는 2026년 평일 휴장일
KRX_2026 = {
    "2026-01-01", "2026-02-16", "2026-02-17", "2026-02-18", "2026-03-02", "2026-05-01", "2026-05-05",
    "2026-05-25", "2026-06-03", "2026-07-17", "2026-08-17", "2026-09-24", "2026-09-25", "2026-10-05",
    "2026-10-09", "2026-12-25", "2026-12-31",
}


class CalendarTests(unittest.TestCase):
    def test_2026_matches_krx_announcement(self):
        data = json.loads(Path(mc._FILE).read_text(encoding="utf-8"))
        got = {k for k in data["kr"] if k.startswith("2026")}
        self.assertEqual(got, KRX_2026)

    def test_required_categories_exist_2024_to_2027(self):
        data = mc._data()["kr"]
        for y in range(2024, 2028):
            self.assertIn(f"{y}-12-31", data, f"{y} 연말 휴장")
        self.assertIn("2024-04-10", data)  # 총선
        self.assertIn("2025-06-03", data)  # 대선
        self.assertIn("2026-06-03", data)  # 지방선거
        self.assertIn("2024-02-12", data)  # 설날 대체
        self.assertIn("2025-10-08", data)  # 추석 대체
        self.assertIn("2024-09-17", data)  # 추석
        self.assertIn("2025-01-27", data)  # 임시공휴일

    def test_weekend_and_reason(self):
        self.assertEqual(mc.kr_holiday(date(2026, 11, 28)), "주말")
        self.assertEqual(mc.kr_holiday(date(2026, 12, 25)), "성탄절")
        self.assertIsNone(mc.kr_holiday(date(2026, 11, 30)))
        self.assertTrue(mc.is_kr_trading_day(date(2026, 11, 30)))
        self.assertFalse(mc.is_kr_trading_day(date(2026, 12, 31)))

    def test_next_trading_day_skips_holidays(self):
        self.assertEqual(mc.next_kr_trading_day(date(2026, 2, 13)), date(2026, 2, 19))  # 금 → 설 연휴 건너뜀
        self.assertEqual(mc.next_kr_trading_day(date(2026, 12, 30)), date(2027, 1, 4))  # 12/31 휴장, 1/1 휴장, 주말
        self.assertEqual(mc.next_kr_trading_day(date(2026, 11, 30)), date(2026, 12, 1))
        self.assertEqual(mc.next_kr_trading_day(date(2026, 9, 23)), date(2026, 9, 28))

    def test_unconfirmed_2027_substitute_removed(self):
        self.assertTrue(mc.is_kr_trading_day(date(2027, 5, 3)))

    def test_us_holidays_and_early_close(self):
        self.assertEqual(mc.us_holiday(date(2026, 11, 26)), "추수감사절")
        self.assertEqual(mc.us_holiday(date(2026, 7, 3)), "독립기념일(대체)")
        self.assertEqual(mc.us_holiday(date(2025, 1, 9)), "카터 전 대통령 국가 애도의 날")
        self.assertIsNone(mc.us_holiday(date(2026, 11, 27)))
        self.assertEqual(mc.us_early_close(date(2026, 11, 27)), "추수감사절 다음날")
        self.assertEqual(mc.us_early_close(date(2026, 12, 24)), "크리스마스 이브")
        self.assertIsNone(mc.us_early_close(date(2026, 11, 30)))

    def test_reaction_day(self):
        kst = ZoneInfo("Asia/Seoul")
        # FOMC 12/9 14:00 ET = 12/10 04:00 KST → 같은 날 정규장이 첫 반응
        self.assertEqual(future.reaction_day(datetime(2026, 12, 10, 4, 0, tzinfo=kst)), date(2026, 12, 10))
        # CPI 12/10 08:30 ET = 12/10 22:30 KST → 다음 거래일
        self.assertEqual(future.reaction_day(datetime(2026, 12, 10, 22, 30, tzinfo=kst)), date(2026, 12, 11))
        # 금요일 밤 → 월요일
        self.assertEqual(future.reaction_day(datetime(2026, 12, 4, 22, 30, tzinfo=kst)), date(2026, 12, 7))
        # 새벽 발표인데 그날이 휴장(성탄절)이면 다음 거래일
        self.assertEqual(future.reaction_day(datetime(2026, 12, 25, 4, 0, tzinfo=kst)), date(2026, 12, 28))

    def test_study_and_display_use_same_reaction_day(self):
        """과거 이벤트 스터디(reaction: ET 발표일 다음 첫 한국 거래일)와 화면의 반응일이 항상 같다."""
        import pandas as pd

        et, kst = ZoneInfo("America/New_York"), ZoneInfo("Asia/Seoul")
        days = [d.date() for d in pd.bdate_range("2026-11-02", "2027-02-26") if mc.is_kr_trading_day(d.date())]
        returns = pd.Series(range(len(days)), index=pd.DatetimeIndex(days), dtype=float)
        cases = [  # (ET 발표일, 시각)
            (date(2026, 12, 9), (14, 0)),   # FOMC
            (date(2027, 1, 27), (14, 0)),   # FOMC
            (date(2026, 12, 10), (8, 30)),  # CPI
            (date(2026, 12, 4), (8, 30)),   # 고용(금)
            (date(2026, 12, 24), (8, 30)),  # 한국은 12/25 휴장
            (date(2026, 12, 30), (8, 30)),  # 12/31 휴장 + 1/1 휴장
            (date(2027, 2, 5), (8, 30)),    # 설 연휴(2/8~9) 직전
        ]
        for d, (h, m) in cases:
            when = datetime(d.year, d.month, d.day, h, m, tzinfo=et).astimezone(kst)
            expected_day = future.reaction_day(when)
            study_value = future.reaction(returns, "KR", d)
            self.assertEqual(study_value, float(days.index(expected_day)), f"{d} {h}:{m}")

    def test_range_covers(self):
        self.assertTrue(mc.covered(date(2024, 1, 2)))
        self.assertFalse(mc.covered(date(2028, 1, 3)))


if __name__ == "__main__":
    unittest.main()
