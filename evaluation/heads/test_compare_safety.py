"""A good aggregate must never hide unsafe decisions from a second roster."""

import unittest

from compare_safety import census, inspect
from decision import Query
from protocol import probe


def event(subject, roster, winner="-", status="match", condition="front"):
    visit = probe("hd", subject, 1000, condition)
    return Query(visit, "hd-1000", roster, status, winner, ())


class AuditTests(unittest.TestCase):
    def test_block_every_wrong_choice_and_any_tie_selection(self):
        samples = [
            ("1", event("C", "AC", "C")),
            ("2", event("C", "AC", "A")),
            ("3", event("F", "AC", "A")),
            ("4", event("D", "AC", "C")),
            ("5", event("A", "AC", "A", condition="tie-left")),
            ("6", event("F", "AC", status="unknown", condition="tie-right")),
        ]
        counts, incidents = inspect(samples)
        self.assertEqual(counts["total"], 6)
        self.assertEqual(counts["members"], 2)
        self.assertEqual(counts["nonmembers"], 2)
        self.assertEqual(counts["ties"], 2)
        self.assertEqual(counts["blocked"], 4)
        self.assertEqual(counts["correct"], 1)
        self.assertEqual(counts["explicit_unknown"], 0)
        self.assertEqual([r["visit"] for r in incidents], ["2", "3", "4", "5"])
        self.assertIsNone(incidents[-1]["subject"])

    def test_never_count_abstention_or_missing_measurement_as_unknown(self):
        statuses = (
            "unknown",
            "ambiguous",
            "changed",
            "unfinished",
            "incomplete",
            "empty",
            "presentation",
        )
        rows = [event("O", "AC", status=reason) for reason in statuses]
        counts = census(rows + [event("C", "AC", status="unknown")])
        self.assertEqual(counts["explicit_unknown"], 1)
        self.assertEqual(counts["member_rejected"], 1)
        self.assertEqual(counts["correct"], 0)
        self.assertEqual(counts["blocked"], 0)
        for state in statuses[1:]:
            self.assertEqual(counts[state], 1)
        with self.assertRaises(ValueError):
            census([event("P", "AC", status="unrecognized")])

    def test_other_gallery_membership_is_not_fixed_to_ac(self):
        counts = census([event("B", "B", "B"), event("A", "B", "B")])
        self.assertEqual((counts["correct"], counts["false_selection"]), (1, 1))
        self.assertEqual(counts["blocked"], 1)
