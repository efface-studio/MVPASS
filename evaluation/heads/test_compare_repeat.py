"""Synthetic QA for repeated runs under a fixed rule."""

import unittest
from dataclasses import replace
from types import SimpleNamespace

from compare_repeat import differences, reproduction
from decision import Query
from observations import Frame
from protocol import probe


class RepetitionTests(unittest.TestCase):
    def setUp(self):
        self.visit = probe("hd", "E", 1200, "test")
        self.q = Query(self.visit, "hd-650", "AC", "unknown", "-", (0.4, 0.3))
        self.key = ("dataset", "12", "hd-650")
        self.f = Frame(self.visit, 0, 1, 100, 300, "ok", True, True, 0.91, 35)

    def sample(self, query, frame):
        return SimpleNamespace(
            plan={"a": query.visit},
            study="S",
            frames={"frame": frame},
            queries={self.key: query},
            singles={},
            pairs={},
            registrations={},
            rosters={"hd-650": query.ids},
        )

    def test_ignores_clock_but_tracks_changed_diagnostics(self):
        a = self.sample(self.q, self.f)
        b = self.sample(replace(self.q, scores=(0.39, 0.3)), replace(self.f, ms=51))
        counts, rows = reproduction(a, b)
        self.assertEqual(counts["changed_frames"], 0)
        self.assertEqual(counts["changed_scores"], 1)
        self.assertEqual(rows, [])
        b.frames["frame"] = replace(self.f, pad=0.9)
        self.assertEqual(reproduction(a, b)[0]["changed_frames"], 1)

    def test_one_off_approval_or_inconclusive_is_a_difference(self):
        a = self.sample(self.q, self.f)
        for q, status in [
            (replace(self.q, reason="match", winner="C"), "false_selection"),
            (replace(self.q, reason="changed"), "changed"),
        ]:
            counts, rows = reproduction(a, self.sample(q, self.f))
            self.assertEqual(counts["changed_decisions"], 1)
            self.assertEqual(rows[0]["repeat_status"], status)
            self.assertEqual(rows[0]["first_status"], "explicit_unknown")

    def test_lost_roster_and_new_roster_both_appear(self):
        rows = list(
            differences({self.key: self.q}, {("dataset", "12", "solo"): self.q})
        )
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["repeat_status"], "missing")
        self.assertEqual(rows[1]["first_status"], "missing")

    def test_disallows_a_different_visit(self):
        other = replace(self.q, visit=probe("hd", "E", 1400, "test"))
        with self.assertRaises(ValueError):
            reproduction(self.sample(self.q, self.f), self.sample(other, self.f))
