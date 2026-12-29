"""Only a complete one-to-one historical control is comparable."""

import unittest

from early_mixed import first_pass, single_gallery
from mixed_tracks import MixedPlan
from test_mixed_tracks import observations


def row(insert, slot):
    return "\t".join(
        [
            "X",
            "third-hd-1400-control",
            "hd-650",
            "A",
            insert,
            slot,
            "match",
            ",".join(["0"] * 38),
        ]
    )


class EarlyMixed(unittest.TestCase):
    def test_single_roster_matches_receiver_and_observation_in_both_passes(self):
        raw = observations()
        raw.rosters = {"single-A-hd-650": "A", "hd-650": "AB"}
        plan = MixedPlan(raw, "third")
        outcomes = bytearray([ord("A")] * plan.size)
        controls = [row("A", "0"), *(row("B", i) for i in "012")]
        visits, same = first_pass(controls)
        self.assertEqual(len(same), 1)
        self.assertEqual(len(visits), 3)
        self.assertEqual(single_gallery(plan, outcomes), visits)
        raw.rosters["single-A-hd-650"] = "B"
        with self.assertRaises(ValueError):
            single_gallery(plan, outcomes)

    def test_missing_duplicate_and_nonfinite_legacy_fields_are_rejected(self):
        same = row("A", "0")
        changed = row("B", "1")
        for bad in (
            [changed],
            [same],
            [same, changed, changed],
            [same, same, changed],
            [same, changed[:-2]],
            [same, changed[:-1] + "nan"],
            [same, row("B", "3")],
        ):
            with self.assertRaises(ValueError):
                first_pass(bad)
