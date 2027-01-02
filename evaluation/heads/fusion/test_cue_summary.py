import unittest
from dataclasses import replace

from admission_trace import Attempt
from cue_summary import COUNTS, stats


class CueSummaryTests(unittest.TestCase):
    def test_different_deadlines_and_discontinuous_front(self):
        sample = Attempt(
            "rate-fhd", "00000", "light-original", "", "registered", "A", 5000, 0, 0, (3,) * 5, ""
        )
        cases = [
            (sample, True),
            (replace(sample, elapsed=5033), True),
            (replace(sample, elapsed=4600), False),
            (
                replace(
                    sample,
                    state="unfinished",
                    elapsed=5400,
                    drops=2,
                    clears=1,
                    samples=(3, 0, 2, 3, 3),
                ),
                False,
            ),
        ]
        counts = dict(zip(COUNTS, stats(cases), strict=True))
        self.assertEqual(counts["attempts"], 4)
        self.assertEqual(counts["completed"], 3)
        self.assertEqual(counts["within_5s"], 2)
        self.assertEqual(counts["continuous_within_5s"], 1)
        self.assertEqual(counts["continuous_completed"], 2)
        self.assertEqual(counts["unfinished"], 1)
        self.assertEqual(counts["missing_left"], 1)
        self.assertEqual(counts["missing_right"], 1)
        self.assertEqual(counts["drops"], 1)
        self.assertEqual(counts["resets"], 1)
        self.assertEqual(counts["p95_ms"], 5033)

    def test_incomplete_sweep_is_neither_approval_nor_duplicate(self):
        case = Attempt(
            "far-fhd", "00000", "negative-plane", "", "unfinished", "", 5400, 0, 0, (0,) * 5, ""
        )
        counts = dict(zip(COUNTS, stats([(case, False)]), strict=True))
        self.assertEqual(counts["completed"], 0)
        self.assertEqual(counts["other_outcomes"], 0)
        self.assertEqual(counts["median_ms"], "")
        self.assertEqual(counts["p95_ms"], "")
