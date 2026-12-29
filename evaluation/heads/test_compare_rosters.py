"""Varying enrollment cannot inflate correctness by removing people."""

import unittest
from types import SimpleNamespace

from compare_rosters import cell, cohort, paired_fresh, score_rows
from decision import Query, check_ids
from protocol import probe


def sample(who, roster, status, winner="-"):
    visit = probe("fhd", who, 1100, "front")
    return Query(visit, "fhd-650", roster, status, winner, ())


class FreshTests(unittest.TestCase):
    def test_an_empty_gallery_is_never_an_explicit_rejection(self):
        q = sample("F", "-", "empty")
        self.assertEqual(list(score_rows(q)), [])
        self.assertEqual(cell([q])["hits"], 0)
        self.assertEqual(cell([q])["empty"], 1)
        with self.assertRaises(ValueError):
            list(score_rows(sample("F", "-", "unknown")))

    def test_only_scheduled_reference_labels_can_enter_the_roster(self):
        check_ids("XS", {"X", "Y", "S"})
        with self.assertRaises(ValueError):
            check_ids("XE", {"X", "Y", "S"})
        with self.assertRaises(ValueError):
            check_ids("XS")
        self.assertEqual(
            cohort(sample("W", "X", "unknown"), set("XYZ"), set("VW")), "novel"
        )
        with self.assertRaises(ValueError):
            cohort(sample("Z", "X", "unknown"), set("XY"), set("VW"))

    def test_no_scores_are_invented_for_incomplete_visits(self):
        q = sample("A", "BCA", "incomplete")
        rows = list(score_rows(q))
        self.assertEqual([r["reference"] for r in rows], list(q.ids))
        self.assertTrue(all(r["diagnostic"] is None for r in rows))
        with self.assertRaises(ValueError):
            list(score_rows(sample("A", "BCA", "unknown")))

    def test_members_and_attempts_are_decided_from_actual_roster(self):
        labels = set("ABCD")
        for who, expected in (
            ("B", "member"),
            ("C", "held"),
            ("F", "unseen"),
            ("R", "novel"),
        ):
            q = sample(who, "B", "unknown")
            self.assertEqual(cohort(q, labels), expected)
            self.assertEqual(cell([q])["hits"], int(who != "B"))
        self.assertIsNone(cell([])["meets_95"])
        self.assertEqual(cell([sample("Q", "A", "incomplete")])["hits"], 0)
        self.assertEqual(cell([sample("C", "A", "match", "A")])["blocked"], 1)

    def test_only_unchanged_galleries_are_paired(self):
        item = {
            "camera": "hd",
            "visit": "00199",
            "subject": "H",
            "condition": "left",
            "mm": 1000,
            "roster": "C",
            "verdict": "false_selection",
        }
        original = SimpleNamespace(visits=[item])
        for roster, expected in (("C", 1), ("D", None)):
            after = SimpleNamespace(
                visits=[{**item, "roster": roster, "verdict": "explicit_unknown"}]
            )
            self.assertEqual(next(paired_fresh(original, after))["delta"], expected)
        wrong = SimpleNamespace(visits=[{**item, "mm": 500}])
        with self.assertRaises(ValueError):
            list(paired_fresh(original, wrong))
