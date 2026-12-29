"""A new filename or changed times alone cannot prove reverse-order execution."""

import unittest
from types import SimpleNamespace

from compare_order import (
    CORE_ORDER,
    INPUTS,
    SCALE_INPUTS,
    certificate,
    exposure_order,
    input_hash,
)
from decision import Query
from protocol import probe, references


def control(reverse=False, study="set", cameras=INPUTS):
    e = SimpleNamespace(
        study=study,
        cameras=cameras,
        frames={},
        plan={},
        queries={},
        registrations={},
        rosters={},
    )
    for cam in reversed(cameras) if reverse else cameras:
        ds = f"{study}-{cam}"
        v = next(references(cam, "A"))
        e.plan[ds, "00000"] = v
        e.plan[ds, "00001"] = probe(cam, "E", 1000, "front")
        for i in range(5):
            e.frames[ds, f"00000_{i:04}"] = None
        src = f"{cam}-650"
        e.rosters[src] = "A"
        e.registrations[ds, "00000"] = src, "A", "registered"
    for (ds, key), visit in e.plan.items():
        if visit.mode == "probe":
            for i in range(3):
                e.frames[ds, f"00001_{i:04}"] = None
            for src in sorted(e.rosters):
                e.queries[ds, key, src] = Query(visit, src, "A", "unknown", "-", (0.1,))
    return e


class ReplayOrderTests(unittest.TestCase):
    def test_reverse_core_requires_all_six_in_the_existing_android_order(self):
        first = control(False, "core", CORE_ORDER)
        repeat = control(True, "core", CORE_ORDER)
        self.assertEqual(exposure_order(first, False, initial=CORE_ORDER), CORE_ORDER)
        self.assertEqual(
            exposure_order(repeat, True, initial=CORE_ORDER), CORE_ORDER[::-1]
        )
        for wrong in (first, control(True, "core", INPUTS)):
            with self.assertRaises(ValueError):
                exposure_order(wrong, True, initial=CORE_ORDER)
        with self.assertRaises(ValueError):
            exposure_order(control(True, "core", INPUTS), True, initial=INPUTS)

    def test_reversed_scale_follows_the_original_order_for_each_runner(self):
        for order in SCALE_INPUTS:
            replay = control(True, "scale", order)
            self.assertEqual(exposure_order(replay, True, initial=order), order[::-1])
            other = next(s for s in SCALE_INPUTS if s != order)
            with self.assertRaises(ValueError):
                exposure_order(replay, True, initial=other)
            with self.assertRaises(ValueError):
                exposure_order(control(False, "scale", order), True, initial=order)
        with self.assertRaises(ValueError):
            exposure_order(control(), False, initial=order)

    def setUp(self):
        self.digests = {f"set-{cam}": str(i) * 64 for i, cam in enumerate(INPUTS)}
        self.first = input_hash("set", self.digests, INPUTS)
        self.second = input_hash("set", self.digests, reversed(INPUTS))

    def test_opposite_order_same_rosters_and_decisions(self):
        left = certificate(control(), self.digests, False, self.first)
        right = certificate(control(True), self.digests, True, self.second)
        for label in (
            "input_order",
            "frame_order",
            "registration_order",
            "decision_order",
        ):
            self.assertNotEqual(left[label + "_sha256"], right[label + "_sha256"])
        for label in ("registrations", "rosters", "verdicts"):
            self.assertEqual(left[label + "_sha256"], right[label + "_sha256"])

    def test_checks_the_order_in_both_frames_and_queries(self):
        e = control(True)
        with self.assertRaises(ValueError):
            certificate(e, self.digests, False, self.first)
        e.queries = control().queries
        with self.assertRaises(ValueError):
            certificate(e, self.digests, True, self.second)
        e = control(True)
        e.registrations = control().registrations
        with self.assertRaises(ValueError):
            certificate(e, self.digests, True, self.second)

    def test_detects_a_changed_camera_group_or_timestamp_sequence(self):
        e = control()
        with self.assertRaises(ValueError):
            certificate(e, self.digests, False, self.second)
        key = next(iter(e.frames))
        e.frames[key] = e.frames.pop(key)
        with self.assertRaises(ValueError):
            certificate(e, self.digests, False, self.first)
