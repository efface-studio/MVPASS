"""Post-selection must never replace the all-trial result."""

import unittest

from compare_targets import DISCLOSED, aggregate, reaches, study_rows, subsets


def row(study, hits=1999):
    return {
        "engine": "ap",
        "version": "v4",
        "study": study,
        "rosters": 1,
        "total": 2003,
        "members": 200,
        "correct": hits - 1800,
        "nonmembers": 1800,
        "explicit_unknown": 1800,
        "ties": 3,
        "blocked": 1,
        "tie_selection": 1,
    }


def detail(unit, **kwargs):
    return {
        **unit,
        "method": "sequence",
        "camera": "hd",
        "source": "hd-650",
        "roster": "AC",
        **kwargs,
    }


class GoalTests(unittest.TestCase):
    def test_no_rounding_and_empty(self):
        self.assertIsNone(reaches(0, 0))
        self.assertEqual(reaches(499, 500), 1)
        self.assertEqual(reaches(99799, 100000), 0)
        with self.assertRaises(ValueError):
            reaches(2, 1)

    def test_total_pass_can_hide_member_miss(self):
        result = aggregate([row("core")])
        self.assertEqual(result["eligible"], 2000)
        self.assertEqual(
            (
                result["met_total"],
                result["met_member"],
                result["met_outside"],
                result["met_both"],
            ),
            (1, 0, 1, 0),
        )
        self.assertEqual(
            (result["ties"], result["tie_selection"], result["blocked"]), (3, 1, 1)
        )
        results = list(subsets([result, aggregate([row("blind", 1900)])]))
        self.assertEqual([x["included"] for x in results], [2, 1, 0])
        self.assertEqual([x["selected_after_scoring"] for x in results], [0, 1, 1])
        self.assertIsNone(results[2]["met_total"])

    def test_exclude_replays_old_and_unseen_cohorts(self):
        rows = [row(s) for s in DISCLOSED]
        rows.extend(
            [
                row("fourth"),
                row("fifth"),
                {**row("core"), "version": "original"},
                {**row("core"), "repeat": 1},
            ]
        )
        sources = [detail(x) for x in rows]
        per_study, per_source = study_rows("ap", rows, sources)
        self.assertEqual([r["study"] for r in per_study], list(DISCLOSED))
        self.assertEqual(len(per_source), len(DISCLOSED))
        for broken in (
            sources[1:],
            sources + [sources[0]],
            [detail(rows[0], correct=1), *sources[1:]],
        ):
            with self.assertRaises(ValueError):
                study_rows("ap", rows, broken)
        with self.assertRaises(ValueError):
            study_rows("ap", rows[1:], sources)
