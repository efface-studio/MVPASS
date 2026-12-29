"""Small synthetic schedules, no camera model, output directory or network required."""

import csv
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path

from crowd import groups
from decision import Query, read_query
from measures import Trial, foreground, outcomes
from observations import read_frame
from partitions import in_band
from protocol import probe
from registries import greedy, independent
from tables import save
from verification import diagnostics, roc


def sample(subject="H"):
    visit = probe("fhd", subject, 1500, "front")
    return Query(visit, "reverse-fhd-650", "JIH", "match", "H", (0.1, 0.2, 0.8))


def frame(v, i=0, width=90, x=960):
    return read_frame(
        [
            "F",
            "fake",
            f"00000_{i:04}",
            "1",
            str(width),
            str(x),
            "ok",
            "1",
            "1",
            "0.91",
            "2",
        ],
        {("fake", "00000"): v},
    )


class TestMeasures(unittest.TestCase):
    def test_different_claims(self):
        a = sample()
        missed = replace(a, reason="unfinished", winner="-")
        chosen = replace(sample("I"), winner="J")
        tie = replace(sample("H"), visit=replace(a.visit, condition="tie-left"))
        parts = outcomes([a, missed, chosen, sample("L"), sample("A"), tie])
        self.assertEqual(parts["member"], 3)
        self.assertEqual(parts["member_correct"], 1)
        self.assertEqual(parts["member_wrong_identity"], 1)
        self.assertEqual(parts["member_incomplete"], 1)
        self.assertEqual(parts["unseen_false_selection"], 1)
        self.assertEqual(parts["not_in_gallery_false_selection"], 1)
        self.assertEqual(parts["tie_selected"], 1)

    def test_position_and_identity_are_separate(self):
        pair, tie, group = list(groups("fhd"))[:3]
        self.assertEqual(foreground(frame(pair, x=700)), "nearest")
        self.assertEqual(foreground(frame(group, x=1220)), "other")
        self.assertEqual(foreground(frame(tie, x=700)), "selected")
        self.assertEqual(foreground(replace(frame(tie), center=-1)), "held")

    def test_visit_needs_all_widths_and_uses_the_median(self):
        q = sample()
        f = tuple(frame(q.visit, i, w) for i, w in enumerate([132, 93, 91]))
        t = Trial("00000", q, f)
        self.assertEqual(t.width, 93)
        self.assertTrue(in_band(t.width, 93, 0))
        self.assertTrue(in_band(96, 93, 3))
        self.assertFalse(in_band(97, 93, 3))
        missing = replace(t, frames=(*f[:2], replace(f[-1], width=0)))
        self.assertFalse(in_band(missing.width, 93, 3))

    def test_impossible_rows(self):
        query = sample()
        row = [
            "Q",
            "extended-fhd",
            "00016",
            query.source,
            query.ids,
            "match",
            "L",
            "0.3,0.4,0.5",
        ]
        with self.assertRaisesRegex(ValueError, "decision"):
            read_query(row, query.visit, {query.source: query.ids})
        with self.assertRaisesRegex(ValueError, "unlocated"):
            frame(query.visit, width=0)
        with self.assertRaisesRegex(ValueError, "bounds"):
            frame(query.visit, x=1920)

    def test_ordering_changes_retained_labels(self):
        edges = {("A", "B"), ("A", "C")}
        self.assertEqual(greedy("ABC", edges), "A")
        self.assertEqual(greedy("CBA", edges), "CB")
        self.assertTrue(independent("CB", edges))
        self.assertFalse(independent("BA", edges))

    def test_missing_scores_and_equal_scores(self):
        a = replace(sample(), scores=(0.4,))
        rows, observations = diagnostics(
            iter([(a, True), (a, False), (replace(a, scores=()), True)])
        )
        self.assertEqual(rows["genuine_probes"], 2)
        self.assertEqual(rows["genuine_measured"], 1)
        self.assertEqual(rows["eer"], 0.5)
        points = list(roc(observations))
        self.assertEqual(len(points), 2)
        self.assertEqual(points[-1], {"score_ge": 0.4, "tar": 1.0, "fmr": 1.0})

    def test_csv_does_not_replace_or_run_formulas(self):
        with tempfile.TemporaryDirectory() as path:
            d = Path(path)
            row = {"label": "한글, 지표", "n": 4}
            save(d, "k", [row])
            with self.assertRaises(FileExistsError):
                save(d, "k", [row])
            with (d / "k.csv").open(encoding="utf-8-sig", newline="") as f:
                self.assertEqual(next(csv.DictReader(f))["label"], row["label"])
            with self.assertRaisesRegex(ValueError, "unsafe cell"):
                save(d, "bad", [{"name": " =2+2"}])
