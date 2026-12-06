import math
import unittest

import numpy as np
import pandas as pd

import future


class FutureTests(unittest.TestCase):
    def test_wilson_bounds(self):
        lo, hi = future.wilson(7, 10)
        self.assertTrue(0 < lo < 0.7 < hi < 1)
        self.assertTrue(future.wilson(0, 0) == (0.0, 0.0))


    def test_describe_counts(self):
        stats = future.describe([1.0, -2.0, 3.0, 0.5], 1.0)
        self.assertTrue(stats["n"] == 4 and stats["up"] == 3 and stats["down"] == 1)
        self.assertTrue(stats["upRatio"] == 75.0)
        self.assertTrue(stats["meanAbs"] == 1.62 or abs(stats["meanAbs"] - 1.625) < 0.01)
        self.assertTrue(future.describe([], None) is None)


    def test_reaction_kr_uses_next_trading_day(self):
        idx = pd.to_datetime(["2026-12-09", "2026-12-10", "2026-12-11"])
        kr = pd.Series([0.1, -1.5, 2.0], index=idx)
        self.assertTrue(future.reaction(kr, "KR", pd.Timestamp("2026-12-09").date()) == -1.5)
        self.assertTrue(future.reaction(kr, "US", pd.Timestamp("2026-12-09").date()) == 0.1)
        self.assertTrue(future.reaction(kr, "US", pd.Timestamp("2026-12-12").date()) is None)


    def test_vol_probabilities_symmetry_and_bounds(self):
        rng = np.random.default_rng(1)
        idx = pd.bdate_range("2022-01-03", periods=800)
        ret = pd.Series(rng.normal(0, 0.01, len(idx)), index=idx)
        out = future.vol_probabilities(ret, "index", np.random.default_rng(2), sims=8000)
        self.assertTrue(out is not None)
        h1 = out["h1"]
        self.assertTrue(40 < h1["mc"]["up"] < 60)
        self.assertTrue(abs(h1["mc"]["above"] - h1["mc"]["below"]) < 6)
        # 1% 변동성이면 하루 ±1% 이상 확률은 정규분포 기준 약 32%
        self.assertTrue(abs(h1["normal"]["above"] - (1 - future.norm_cdf(1 / (out["sigmaDailyPct"]))) * 100) < 1.5)
        self.assertTrue(out["h5"]["mc"]["p05"] < out["h5"]["mc"]["p50"] < out["h5"]["mc"]["p95"])


    def test_shift_month(self):
        self.assertTrue(future.shift_month("2026-01", -1) == "2025-12")
        self.assertTrue(future.shift_month("2026-12", 1) == "2027-01")


    def test_signal_cpi_direction(self):
        frame = pd.DataFrame(
            {
                "observation_date": pd.to_datetime(["2025-09-01", "2025-10-01", "2026-09-01", "2026-10-01"]),
                "CPIAUCSL": [100.0, 100.0, 103.0, 104.0],
            }
        )
        sig = future.signal_for({"type": "CPI", "ref": "2026-10", "date": pd.Timestamp("2026-11-10").date()}, {"CPIAUCSL": frame})
        self.assertTrue(sig == "strong")
        self.assertTrue(math.isclose(future.yoy_at(frame, "CPIAUCSL", "2026-09"), 3.0, abs_tol=0.01))


if __name__ == "__main__":
    unittest.main()
