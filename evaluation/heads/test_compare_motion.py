"""Check common and changed galleries never share a denominator."""

import unittest
from dataclasses import replace

from compare_motion import align, change_rows, distance_rows, panels, scan_groups
from protocol import probe
from traces import Clip


def scan(src, gallery):
    visit = replace(probe("fhd", "A", 1500, "front"), mode="scan")
    return Clip(visit, "00123", "mesh", src, gallery, gallery, "unknown", "-", 700, ())


class MotionPanelTests(unittest.TestCase):
    def test_control_can_finish_even_when_sequential_enrollment_is_empty(self):
        old = scan("reference-650", "C")
        isolated = scan("paired-B-1000", "B")
        newcomer = replace(
            old,
            visit=replace(old.visit, subject="E"),
            visit_id="00200",
            result="ambiguous",
        )
        x, y = list(scan_groups([old, isolated, newcomer]))
        self.assertEqual(
            (x["gallery_type"], x["enrollment_mm"], x["sources"]), ("paired", 1000, 1)
        )
        self.assertEqual(
            (y["gallery_type"], y["enrollment_mm"], y["recordings"]),
            ("reference", 650, 2),
        )
        self.assertEqual((y["unseen_refused"], y["not_in_gallery_refused"]), (0, 1))
        self.assertEqual((x["unseen_target"], y["unseen_target"]), (None, 0))

    def test_preserve_undecided_scans_and_distinguish_reused_clips(self):
        matched = replace(scan("one", "A"), result="match", winner="A")
        other = scan("two", "B")
        held = replace(scan("three", "C"), result="ambiguous")
        waiting = replace(
            other,
            visit=replace(other.visit, mm=2000),
            visit_id="00092",
            result="unfinished",
        )
        near, far = distance_rows([matched, other, held, waiting])
        self.assertEqual(
            (near["total"], near["recordings"], near["correct"]), (3, 1, 1)
        )
        self.assertEqual(
            (near["explicit_unknown"], near["ambiguous"], near["rejection_target"]),
            (1, 1, 0),
        )
        self.assertEqual(
            (near["correct_mean_input_ms"], near["refused_p95_input_ms"]), (700, 700)
        )
        self.assertEqual(
            (far["unfinished"], far["member_target"], far["rejection_target"]),
            (1, None, 0),
        )
        self.assertIsNone(far["refused_mean_input_ms"])

    def test_added_lost_and_changed_rosters(self):
        a, b, c, d = (scan(src, src) for src in "ABCD")
        pairs = list(align([a, b, c], [a, d, replace(c, before="AC", after="AC")]))
        self.assertEqual(
            [scope for scope, _, _ in pairs],
            ["shared", "lost", "roster_changed", "added"],
        )
        entries = list(change_rows(pairs))
        self.assertIsNone(entries[1]["after_verdict"])
        self.assertIsNone(entries[3]["before_verdict"])
        self.assertEqual(entries[2]["before_verdict"], "explicit_unknown")
        self.assertEqual(entries[2]["after_verdict"], "member_rejected")
        groups = list(panels(pairs))
        self.assertEqual(len(groups), 6)
        self.assertTrue(all(r["total"] == 1 for r in groups))
        self.assertTrue(all(r["blocked"] == 0 for r in groups))

    def test_duplicate_or_different_input_rejected(self):
        a = scan("A", "A")
        with self.assertRaises(ValueError):
            list(align([a, a], [a]))
        with self.assertRaises(ValueError):
            list(align([a], [replace(a, mode="rgb")]))
        with self.assertRaises(ValueError):
            list(align([a], [replace(a, visit=replace(a.visit, mm=500))]))
