"""Direct-rule ablation: check the evidence and the cost of a safer outcome."""

import unittest
from types import SimpleNamespace

from compare_direct import contrasts, describe, require_same_evidence
from decision import Query
from protocol import probe


def event(subject, winner, reason="match"):
    visit = probe("hd", subject, 1300, "front")
    return Query(visit, "hd-650", "AC", reason, winner, (0.5, 0.45))


class DecisionControlTests(unittest.TestCase):
    def test_holds_and_explicit_rejections_remain_separate(self):
        a = [
            event("E", "A"),
            event("F", "C"),
            event("C", "A"),
            event("A", "A"),
            event("E", "-", "unknown"),
        ]
        b = [
            event("E", "-", "unknown"),
            event("F", "-", "ambiguous"),
            event("C", "C"),
            event("A", "-", "changed"),
            event("E", "C"),
        ]
        old = {("d", i, "hd-650"): q for i, q in enumerate(a)}
        new = {("d", i, "hd-650"): q for i, q in enumerate(b)}
        result, matrix = describe(old, new)
        self.assertEqual(result["stopped"], 3)
        self.assertEqual(result["to_rejection"], 1)
        self.assertEqual(result["to_hold"], 1)
        self.assertEqual(result["to_correct"], 1)
        self.assertEqual(result["introduced"], 1)
        self.assertEqual(result["member_loss"], 1)
        self.assertEqual(result["candidate_explicit_unknown"], 1)
        self.assertEqual(result["gains"], 2)
        self.assertEqual(result["losses"], 2)
        self.assertEqual(sum(row["count"] for row in matrix), len(a))
        self.assertEqual(len(list(contrasts(old, new))), len(a))

    def test_negative_first_score_is_exported_as_an_array(self):
        q = event("E", "-", "unknown")
        query = Query(q.visit, q.source, q.ids, q.reason, q.winner, (-0.1, 0.1))
        row = {("d", 0, "hd-650"): query}
        sample = next(contrasts(row, row))
        self.assertEqual(sample["direct_scores"], "[-0.1, 0.1]")
        self.assertEqual(sample["candidate_scores"], "[-0.1, 0.1]")

    def test_rejects_a_missing_visit_or_changed_ground_truth(self):
        with self.assertRaises(ValueError):
            describe({1: event("A", "C")}, {})
        with self.assertRaises(ValueError):
            describe({1: event("A", "C")}, {1: event("C", "C")})

    def test_control_excludes_different_frame_or_gallery(self):
        a = SimpleNamespace(
            queries={1: event("A", "A")}, frames={"f": True}, rosters={"a": "AC"}
        )
        for field in ("frames", "rosters", "queries"):
            b = SimpleNamespace(**vars(a))
            setattr(b, field, {})
            with self.assertRaises(ValueError):
                require_same_evidence(a, b)
