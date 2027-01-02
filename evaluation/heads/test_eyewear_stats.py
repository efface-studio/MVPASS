"""Counterfactual estimates cannot replace a hold with a successful rejection."""

import unittest
from dataclasses import replace
from types import SimpleNamespace

from decision import Query
from eyewear_stats import paired_rows
from fifth_specs import SLOTS
from protocol import probe, references


def trace(*results):
    enrolled = next(iter(SLOTS))
    reference = next(references("hd", enrolled))
    plan = {0: reference}
    queries = {}
    for key, (who, reason) in enumerate(results, 1):
        visit = probe("hd", who, 1420, "lenses", glasses=True)
        plan[key] = visit
        q = Query(
            visit,
            "hd-650",
            enrolled,
            reason,
            enrolled if reason == "match" else "-",
            () if reason == "incomplete" else (0.52,),
        )
        queries["fifth-hd", str(key), q.source] = q
    return SimpleNamespace(
        study="fifth",
        plan=plan,
        queries=queries,
        rosters={"hd-650": enrolled},
        registrations={},
        singles={},
        pairs={},
        frames={},
    )


class CounterfactualTests(unittest.TestCase):
    def test_do_not_cherry_pick_or_count_holds(self):
        who = next(iter(SLOTS))
        a = trace(
            (who, "match"), (who, "unknown"), ("F", "unknown"), ("E", "ambiguous")
        )
        b = trace((who, "incomplete"), (who, "match"), ("F", "changed"), ("E", "match"))
        rows = {(r["scope"], r["key"]): r for r in paired_rows(a, b)}
        total = rows["optical", "all"]
        self.assertEqual(total["gains"], 1)
        self.assertEqual(total["losses"], 2)
        self.assertEqual(total["blocked"], 1)
        self.assertEqual(total["explicit_unknown"], 0)
        self.assertEqual(total["total"], 4)
        person = rows["subject", SLOTS[who]]
        self.assertEqual(person["missed_on_every_roster"], 1)
        self.assertEqual(person["member_95"], 0)
        self.assertIsNone(person["outside_95"])

    def test_any_missing_comparison_or_changed_reference_stops_review(self):
        a, b = trace(("E", "unknown")), trace(("E", "unknown"))
        b.rosters["hd-650"] = "T"
        with self.assertRaisesRegex(ValueError, "changed rosters"):
            list(paired_rows(a, b))
        b.rosters = a.rosters
        b.queries.clear()
        with self.assertRaisesRegex(ValueError, "missing paired"):
            list(paired_rows(a, b))

    def test_control_visit_cannot_be_replaced_or_rescored(self):
        a, b = trace(("E", "unknown")), trace(("E", "unknown"))
        key = next(iter(a.queries))
        visit = probe("hd", "E", 2000, "corridor")
        for e in (a, b):
            e.plan[1] = visit
            e.queries[key] = replace(e.queries[key], visit=visit)
        b.queries[key] = replace(b.queries[key], scores=(0.55,))
        with self.assertRaisesRegex(ValueError, "unchanged query"):
            list(paired_rows(a, b))
