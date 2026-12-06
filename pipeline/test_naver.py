import unittest
from datetime import date

import naver_prices as np_


class NaverTests(unittest.TestCase):
    def test_code(self):
        self.assertEqual(np_.naver_code("005930.KS"), "005930")
        self.assertEqual(np_.naver_code("035720.kq"), "035720")
        self.assertIsNone(np_.naver_code("^KS11"))
        self.assertIsNone(np_.naver_code("AAPL"))
        self.assertIsNone(np_.naver_code("KRW=X"))

    def test_parse_rows_skips_bad(self):
        rows = [
            {"localDate": "20261130", "closePrice": 191100.0},
            {"localDate": "20261127", "closePrice": 179500.0},
            {"localDate": "bad", "closePrice": 1},
            {"localDate": "20261126", "closePrice": 0},
            {"closePrice": 5},
        ]
        self.assertEqual(np_.parse_rows(rows), [(date(2026, 11, 27), 179500.0), (date(2026, 11, 30), 191100.0)])

    def test_prefer_naver_replaces_and_reports(self):
        yahoo = [(date(2026, 11, 27), 179100.0), (date(2026, 11, 30), 191700.0)]
        naver = [(date(2026, 11, 27), 179500.0), (date(2026, 11, 30), 191100.0)]
        merged, diffs = np_.prefer_naver(yahoo, naver)
        self.assertEqual(merged[-1], (date(2026, 11, 30), 191100.0))
        self.assertEqual(merged[0], (date(2026, 11, 27), 179500.0))
        self.assertEqual([d["date"] for d in diffs], ["2026-11-27", "2026-11-30"])
        self.assertEqual(diffs[1], {"date": "2026-11-30", "yahoo": 191700.0, "naver": 191100.0})

    def test_prefer_naver_equal_values_no_diff_and_keeps_older_yahoo(self):
        yahoo = [(date(2026, 10, 1), 100.0), (date(2026, 11, 30), 200.0)]
        naver = [(date(2026, 11, 30), 200.0)]
        merged, diffs = np_.prefer_naver(yahoo, naver)
        self.assertEqual(diffs, [])
        self.assertEqual(len(merged), 2)

    def test_prefer_naver_adds_missing_day(self):
        merged, _ = np_.prefer_naver([(date(2026, 11, 27), 1.0)], [(date(2026, 11, 30), 2.0)])
        self.assertEqual(merged[-1], (date(2026, 11, 30), 2.0))

    def test_official_change_uses_daily_bars_only(self):
        # 2026-12-01 회귀: 네이버 /basic·pcv 의 전일가(삼성 191,700 / 하이닉스 1,237,000)가 아니라
        # 같은 일봉 계열의 직전 봉(11/30 종가 191,100 / 1,249,000)이 등락 기준이어야 한다.
        samsung = [(date(2026, 11, 27), 179500.0), (date(2026, 11, 30), 191100.0), (date(2026, 12, 1), 194800.0)]
        hynix = [(date(2026, 11, 27), 1111000.0), (date(2026, 11, 30), 1249000.0), (date(2026, 12, 1), 1286000.0)]
        close, prev, prev_day = np_.official_change(samsung, date(2026, 12, 1))
        self.assertEqual((close, prev, prev_day), (194800.0, 191100.0, date(2026, 11, 30)))
        self.assertAlmostEqual((close / prev - 1) * 100, 1.94, places=2)
        close, prev, _ = np_.official_change(hynix, date(2026, 12, 1))
        self.assertAlmostEqual((close / prev - 1) * 100, 2.96, places=2)
        self.assertIsNone(np_.official_change(samsung, date(2026, 12, 2)))
        self.assertIsNone(np_.official_change(samsung[:1], date(2026, 11, 27)))

    def test_generate_change_pct_comes_from_naver_bars(self):
        import generate

        yahoo = [(date(2026, 11, 27), 179100.0), (date(2026, 11, 30), 191700.0), (date(2026, 12, 1), 193200.0)]
        naver = [(date(2026, 11, 27), 179500.0), (date(2026, 11, 30), 191100.0), (date(2026, 12, 1), 194800.0)]
        merged, _ = np_.prefer_naver(yahoo, naver)
        current, previous, history = generate.bars_asof(merged, date(2026, 12, 1))
        spec = next(a for a in generate.ASSETS if a["id"] == "005930")
        quote = generate.present_quote(spec, current, previous, history)
        self.assertEqual((quote["close"], quote["prevClose"], quote["changePct"]), (194800.0, 191100.0, 1.94))
        self.assertFalse(hasattr(np_, "apply_official_prev_close"), "공시 전일가(/basic)로 전일 종가를 덮어쓰지 않는다")

    def test_verify_close_flags_provisional_brief(self):
        import verify_close as vc

        quotes = [
            {"id": "005930", "ticker": "005930.KS", "close": 191800.0, "prevClose": 191700.0},
            {"id": "000660", "ticker": "000660.KS", "close": 1286000.0, "prevClose": 1249000.0},
            {"id": "KS11", "ticker": "^KS11", "close": 1.0, "prevClose": 1.0},
        ]
        bars = {
            "005930": [(date(2026, 11, 30), 191100.0), (date(2026, 12, 1), 194800.0)],
            "000660": [(date(2026, 11, 30), 1249000.0), (date(2026, 12, 1), 1286000.0)],
        }
        out = vc.find_mismatches(quotes, bars, date(2026, 12, 1))
        self.assertEqual([m["id"] for m in out], ["005930"])  # 하이닉스는 맞고, 지수는 네이버 대상이 아님
        self.assertEqual((out[0]["naverClose"], out[0]["naverPrevClose"]), (194800.0, 191100.0))
        # 날이 일봉에 없으면(휴장 등) 비교하지 않는다
        self.assertEqual(vc.find_mismatches(quotes, bars, date(2026, 12, 2)), [])

    def test_hashtags_use_service_name_and_legacy_is_flagged(self):
        import generate
        import verify_close as vc

        self.assertIn("장마감츄르", generate.HASHTAGS)
        self.assertNotIn("마감브리핑", generate.HASHTAGS)
        self.assertEqual(vc.legacy_tags(["코스피", "마감브리핑"], ""), ["legacy_hashtag"])
        self.assertEqual(vc.legacy_tags(["코스피"], "본문\n#코스피 #마감브리핑"), ["legacy_hashtag"])
        self.assertEqual(vc.legacy_tags(generate.HASHTAGS, "#장마감츄르"), [])

    def test_index_codes_and_index_mismatch(self):
        import verify_close as vc

        self.assertEqual(np_.naver_index_code("^KS11"), "KOSPI")
        self.assertEqual(np_.naver_index_code("^KQ11"), "KOSDAQ")
        self.assertIsNone(np_.naver_index_code("^GSPC"))
        quotes = [{"id": "KS11", "ticker": "^KS11", "close": 5284.58, "prevClose": 5221.17}]
        bars = {"KOSPI": [(date(2026, 11, 30), 5221.17), (date(2026, 12, 1), 5284.58)]}
        self.assertEqual(vc.find_mismatches(quotes, bars, date(2026, 12, 1)), [])
        quotes[0]["close"] = 5284.0  # 지수는 0.006 허용 → 0.58 차이는 불일치
        self.assertEqual(len(vc.find_mismatches(quotes, bars, date(2026, 12, 1))), 1)


class MarketIndexTests(unittest.TestCase):
    def test_parse_market_rows(self):
        rows = [
            {"localTradedAt": "2026-12-02", "closePrice": "1,325.20", "fluctuations": "-3.80"},
            {"localTradedAt": "2026-12-01", "closePrice": "1,329.00"},
            {"localTradedAt": "2026-12-01T16:00:00-06:00", "closePrice": "86.41", "openPrice": "82.55", "highPrice": "87.09", "lowPrice": "82.29", "fluctuations": "4.01"},
            {"localTradedAt": "2026-12-01T23:00:00Z", "closePrice": "95.66", "openPrice": "95.66", "highPrice": "95.66", "lowPrice": "95.66", "fluctuations": "0.00"},
            {"localTradedAt": "", "closePrice": "1"},
            {"localTradedAt": "2026-12-01", "closePrice": "x"},
        ]
        out = np_.parse_market_rows(rows)
        self.assertEqual(len(out), 4)
        fx = [r for r in out if r["ts"] is None]
        self.assertEqual([r["close"] for r in fx], [1329.0, 1325.2])  # 쉼표 제거, 날짜 오름차순
        wti = next(r for r in out if r["close"] == 86.41)
        self.assertEqual(wti["date"], date(2026, 12, 1))  # 17:00 ET 정산 → 미국 동부 날짜
        self.assertFalse(wti["flat"])
        brent = next(r for r in out if r["close"] == 95.66)
        self.assertTrue(brent["flat"])  # 시고저종 동일·보합 = 정체
        self.assertEqual(np_.parse_market_rows("nope"), [])

    def test_prefer_naver_replaces_krw_basis(self):
        yahoo = [(date(2026, 12, 1), 1323.98), (date(2026, 12, 2), 1325.5)]
        naver = [(date(2026, 12, 1), 1329.0), (date(2026, 12, 2), 1325.2)]
        merged, diffs = np_.prefer_naver(yahoo, naver, tolerance=0.05)
        self.assertEqual(merged[-2:], naver)
        self.assertEqual(len(diffs), 2)


if __name__ == "__main__":
    unittest.main()
