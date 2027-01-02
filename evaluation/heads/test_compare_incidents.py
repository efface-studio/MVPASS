"""One unsafe visit reused across different rosters has several incidents."""

import unittest

from compare_incidents import breakdown


class IncidentsTests(unittest.TestCase):
    def test_separate_pool_and_order_sources(self):
        sample = {
            "subject": "O",
            "selected": "D",
            "reason": "false_selection",
            "visit": "00010",
            "camera": "fhd",
        }
        labels = ("single-D", "seq-3", "rev-10", "pool-15", "back-15")
        total, groups = breakdown([{**sample, "source": f"{k}-hd-650"} for k in labels])
        self.assertEqual(total["unique_visits"], 1)
        self.assertEqual(groups[0]["forward"], 0)
        for category in ("single", "seq", "rev", "pool", "back"):
            self.assertEqual(groups[0][category], 1)

    def test_unique_visits_use_camera_and_recording_not_roster(self):
        example = {
            "subject": "X",
            "selected": "A",
            "reason": "false_selection",
            "visit": "00123",
            "camera": "fhd",
            "source": "fhd-650",
        }
        counts, groups = breakdown(
            [
                example,
                {**example, "source": "single-A-fhd-650"},
                {**example, "camera": "wide", "source": "reverse-fhd-650"},
                {**example, "source": "max-hd-1000", "selected": "C"},
            ]
        )
        self.assertEqual(counts["selections"], 4)
        self.assertEqual(counts["unique_visits"], 2)
        self.assertEqual(counts["identity_pairs"], 2)
        self.assertEqual(counts["sources"], 4)
        self.assertEqual(groups[0]["unique_visits"], 2)
        self.assertEqual(groups[0]["forward"], 1)
        self.assertEqual(groups[0]["single"], 1)
        self.assertEqual(groups[0]["reverse"], 1)
        self.assertEqual(groups[1]["max"], 1)

    def test_no_incidents(self):
        totals, groups = breakdown([])
        self.assertEqual(groups, [])
        self.assertFalse(any(totals.values()))
