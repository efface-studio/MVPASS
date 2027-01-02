"""Outside-gallery selections and unresolved visits must remain distinct."""

import unittest
from types import SimpleNamespace

from decision import Query
from development_snapshot import partition


class Snapshot(unittest.TestCase):
    def test_changed_order_is_not_a_new_visit(self):
        queries = {}
        attempts = [
            ("1", "E", "AC", "match", "A"),
            ("1", "E", "CA", "match", "A"),
            ("2", "D", "AC", "unknown", "-"),
            ("3", "D", "AC", "changed", "-"),
            ("4", "D", "AC", "incomplete", "-"),
            ("5", "A", "AC", "match", "C"),
            ("6", "D", "AC", "match", "C"),
        ]
        for i, (visit, label, ids, reason, winner) in enumerate(attempts):
            frame = SimpleNamespace(
                profile="hd",
                mm=1000,
                subject=label,
                condition="tie-left" if visit == "6" else "front",
            )
            src = "hd-650" if not i else "reverse-hd-650"
            queries["third-hd", visit, src] = Query(frame, src, ids, reason, winner, ())
        totals, issues = partition(
            SimpleNamespace(queries=queries, rosters=["AC", "CA"])
        )
        self.assertEqual((totals["total"], len(issues)), (7, 6))
        self.assertEqual(
            (
                totals["false_selection"],
                totals["wrong_identity"],
                totals["tie_selection"],
            ),
            (2, 1, 1),
        )
        self.assertEqual(
            (
                totals["nonmembers"],
                totals["explicit_unknown"],
                totals["outside_pending"],
                totals["outside_missing"],
            ),
            (5, 1, 1, 1),
        )
        self.assertEqual((totals["blocked"], totals["wrong_visits"]), (4, 3))
        self.assertIsNone(issues[-1]["member"])
