import tempfile
import unittest
from pathlib import Path

from gallery_causes import classify
from gap_summary import comparison, parse


class GalleryCausesTests(unittest.TestCase):
    def test_multiple_and_single_pose_conflicts_are_not_interchangeable(self):
        bad = ["several-majorities", "2", "1", "1", "1", ".15", ".2"]
        with self.assertRaisesRegex(ValueError, "multiple"):
            classify(bad, 3, "ambiguous", "match", "B")
        bad[0] = "unconfirmed-peak"
        self.assertEqual(classify(bad, 3, "ambiguous", "match", "B")[1:], (1, 1, 0.15, 0.2))
        bad[2] = "2"
        with self.assertRaisesRegex(ValueError, "unsupported"):
            classify(bad, 3, "ambiguous", "match", "B")

    def test_extra_gap_requires_competition_and_cannot_approve(self):
        q = ["Q", "core-hd", "00001", "hd-650", "AB", "match", "B", "-"]
        self.assertEqual(comparison(q, ["W", "narrow", "0.0499999", "0.05"]), "narrow")
        self.assertEqual(comparison(q, ["W", "preserved", "0.05", "0.05"]), "preserved")
        point = ["W", "narrow", "0.01", "0.08", "0.06"]
        self.assertEqual(comparison(q, point), "narrow")
        self.assertEqual(comparison(q, point, comparable=True), "preserved")
        with self.assertRaisesRegex(ValueError, "missing peak"):
            comparison(q, point[:-1], comparable=True)
        with self.assertRaisesRegex(ValueError, "impossible"):
            comparison(q, point[:-1] + ["0.009"], comparable=True)
        with self.assertRaisesRegex(ValueError, "classification"):
            comparison(q, ["W", "preserved", "0.0499999", "0.05"])
        q[4] = "B"
        with self.assertRaisesRegex(ValueError, "competitor"):
            comparison(q, ["W", "preserved", "0.08", "0.12"])
        q[5:7] = ["unknown", "-"]
        with self.assertRaisesRegex(ValueError, "no original"):
            comparison(q, ["W", "single", "-", "-"])

    def test_replay_requires_identical_query_and_complete_rows(self):
        with tempfile.TemporaryDirectory() as directory:
            frozen, raw = (Path(directory) / x for x in ("frozen", "extra"))
            q = "Q\tcore-hd\t00001\thd-650\tAB\tmatch\tA\t0.95,0.4\n"
            d = "D" + q[1:]
            w = "W\tpreserved\t0.15\t0.2\n"
            frozen.write_text(q)
            raw.write_text(d + q + w)
            self.assertEqual(parse(frozen, raw)["hd-650"]["preserved"], 1)
            raw.write_text(d + q.replace("0.95", "0.94") + w)
            with self.assertRaisesRegex(ValueError, "changed"):
                parse(frozen, raw)
            raw.write_text(d + q)
            with self.assertRaisesRegex(ValueError, "truncated"):
                parse(frozen, raw)
