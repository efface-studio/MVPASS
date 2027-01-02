"""Independent decision and denominator regressions for the fixed AC roster."""

import unittest
from dataclasses import replace

from compare_summary import cells, paired, stats, visit_row
from compare_trials import Comparison, cohorts, verdict
from decision import Query
from measures import Trial
from observations import Frame
from protocol import probe


def case(label, reason, winner="-"):
    v = probe("hd", label, 1000, "front")
    ok = reason != "incomplete"
    frames = tuple(
        Frame(v, i, 1, 99, 618, "ok", ok, False, 0.76 if ok else None, 8.1)
        for i in range(3)
    )
    return Trial(
        "00008",
        Query(v, "hd-650", "AC", reason, winner, (0.6, 0.4) if ok else ()),
        frames,
    )


def pair(a, b):
    return Comparison("ap", "core", a, b)


class CompareTests(unittest.TestCase):
    def test_only_explicit_unknown_rejects_unseen_and_held(self):
        for subject in "BDEFMNOP":
            self.assertEqual(verdict(case(subject, "unknown").query), "correct")
            for reason in ("incomplete", "ambiguous", "changed"):
                self.assertEqual(verdict(case(subject, reason).query), reason)
            self.assertEqual(
                verdict(case(subject, "match", "A").query), "wrong_identity"
            )

    def test_extra_unseen_subjects_are_never_pooled(self):
        self.assertNotIn("novel", cohorts("core"))
        self.assertEqual(cohorts("holdout")["novel"], "MN")
        self.assertEqual(cohorts("blind")["novel"], "OP")
        with self.assertRaises(ValueError):
            cohorts("missing")

    def test_correct_identity_is_required(self):
        self.assertEqual(verdict(case("A", "match", "C").query), "wrong_identity")
        self.assertEqual(verdict(case("A", "unknown").query), "rejected_member")
        self.assertEqual(verdict(case("A", "match", "A").query), "correct")
        with self.assertRaises(ValueError):
            verdict(replace(case("E", "unknown").query, ids="A"))

    def test_floor_at_95_percent_and_independent_minimum(self):
        x, y = case("E", "unknown"), case("E", "incomplete")
        success = pair(x, x)
        missing = pair(y, y)
        for wins, total, passes in ((38, 40, 1), (37, 40, 0), (9, 10, 0), (10, 10, 1)):
            q = stats([success] * wins + [missing] * (total - wins), "after")
            self.assertEqual((q["meets_95"], q["total"]), (passes, total))
            self.assertEqual(q["extracted"], 3 * wins)
        self.assertIsNone(visit_row(missing)["after_diagnostic_A"])

    def test_regression_and_recovery_are_counted_separately(self):
        x = case("A", "match", "A")
        y = case("A", "changed")
        z = case("A", "incomplete")
        rows = [pair(x, y), pair(y, x), pair(z, x), pair(y, y)]
        out = paired(rows)
        self.assertEqual((out["gained"], out["lost"], out["still_wrong"]), (2, 1, 1))
        self.assertEqual((out["before_correct"], out["after_correct"]), (1, 2))
        with self.assertRaises(ValueError):
            list(cells(rows))
        with self.assertRaises(ValueError):
            pair(y, case("C", "changed"))
