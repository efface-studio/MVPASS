"""Coverage by physically attempted, isolated and diagnostic configurations."""

import unittest
from types import SimpleNamespace

from compare_scope import (
    enrolled_visitors,
    gallery_scenes,
    qualified,
    source_kind,
    split,
)
from decision import Query
from protocol import probe


class SourceScopeTests(unittest.TestCase):
    def test_repeated_matches_do_not_hide_a_person_missing_from_main_roster(self):
        probes = {}
        for camera in ("hd", "fhd"):
            trial = probe(camera, "A", 1100, "eyewear")
            for source in ("single-A-hd-650", "single-A-fhd-650"):
                probes[camera, "00011", source] = Query(
                    trial, source, "A", "unknown", "-", (0.2,)
                )
            probes[camera, "00011", camera + "-650"] = Query(
                trial, camera + "-650", "B", "unknown", "-", (0.2,)
            )
        collection = SimpleNamespace(queries=probes)
        (result,) = enrolled_visitors(collection)
        self.assertEqual(result["visits"], 2)
        self.assertEqual(result["comparisons"], 4)
        self.assertEqual(result["unmatched_visits"], 2)
        self.assertEqual(result["rejected"], 4)
        self.assertEqual(result["primary_visits"], 0)
        probes["fhd", "00011", "fhd-650"] = Query(
            trial, "fhd-650", "A", "match", "A", (0.9,)
        )
        (result,) = enrolled_visitors(collection)
        self.assertEqual(result["comparisons"], 5)
        self.assertEqual(result["unmatched_visits"], 1)
        self.assertEqual(result["primary_visits"], 1)

    def test_scene_separates_primary_from_other_same_and_cross_camera_galleries(self):
        v = probe("hd", "A", 1110, "eyewear")
        other = probe("hd", "F", 1110, "eyewear")
        dim = probe("hd", "A", 1190, "dusk")
        samples = [
            Query(v, "hd-650", "A", "match", "A", (0.85,)),
            Query(v, "hd-1000", "A", "unknown", "-", (0.4,)),
            Query(v, "single-A-fhd-650", "A", "ambiguous", "-", (0.6,)),
            Query(other, "single-A-fhd-650", "A", "incomplete", "-", ()),
            Query(dim, "reverse-hd-650", "B", "match", "B", (0.7,)),
        ]
        rows = list(gallery_scenes(SimpleNamespace(queries=dict(enumerate(samples)))))
        self.assertEqual(sum(r["total"] for r in rows), len(samples))
        by = {(r["scene"], r["scope"]): r for r in rows}
        self.assertEqual(by["eyewear", "primary"]["correct"], 1)
        self.assertEqual(by["eyewear", "same"]["member_rejected"], 1)
        self.assertEqual(by["dusk", "same"]["false_selection"], 1)
        cross = by["eyewear", "cross"]
        self.assertEqual(cross["member_ambiguous"], 1)
        self.assertEqual(cross["member_incomplete"], 0)
        self.assertEqual(cross["incomplete"], 1)
        self.assertEqual(cross["explicit_unknown"], 0)

    def test_keeps_real_attempts_and_controls_in_disjoint_bins(self):
        for source, label in [
            ("hd-650", "sequence"),
            ("seq-15-hd-650", "seq"),
            ("rev-15-hd-650", "rev"),
            ("single-A-hd-650", "single"),
            ("reverse-wide-1000", "reverse"),
            ("max-hd-650", "max"),
            ("back-1-wide-650", "back"),
            ("pool-15-fhd-650", "pool"),
        ]:
            self.assertEqual(source_kind(source), label)
        for source in ("unregistered-hd-650", "ext-650", "wide-800"):
            with self.assertRaises(ValueError):
                source_kind(source)

    def test_diagnostic_success_does_not_rescue_failed_registration(self):
        v = probe("hd", "A", 900, "front")
        samples = [
            Query(v, "single-A-hd-650", "A", "ambiguous", "-", (0.6,)),
            Query(v, "pool-2-fhd-650", "AC", "match", "A", (0.8, 0.5)),
            Query(v, "hd-650", "C", "incomplete", "-", ()),
            Query(v, "reverse-fhd-650", "C", "match", "C", (0.7,)),
        ]
        rows, total = split(SimpleNamespace(queries=dict(enumerate(samples))))
        self.assertEqual(sum(r["total"] for r in total), 4)
        by_name = {r["method"]: r for r in rows}
        self.assertEqual(by_name["pool"]["member_target"], 1)
        self.assertEqual(by_name["single"]["member_target"], 0)
        self.assertEqual(by_name["sequence"]["rejection_target"], 0)
        self.assertIsNone(by_name["sequence"]["member_target"])
        self.assertEqual(by_name["reverse"]["scope"], "cross")
        self.assertEqual(by_name["reverse"]["blocked"], 1)
        self.assertEqual(qualified(19, 20), 1)
        self.assertEqual(qualified(18, 20), 0)
