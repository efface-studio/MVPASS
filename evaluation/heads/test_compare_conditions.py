"""An unavailable detector width or ambiguous foreground cannot be a success."""

import unittest
from dataclasses import replace

from compare_conditions import assignments, measure
from crowd import groups
from decision import Query
from measures import Trial
from observations import Frame
from protocol import probe


def trial(visit, widths):
    query = Query(visit, "fhd-650", "A", "incomplete", "-", ())
    return Trial(
        "00000",
        query,
        tuple(
            Frame(
                visit,
                i,
                1 if w else 0,
                w,
                960 if w else -1,
                "ok" if w else "none",
                bool(w),
                False,
                None,
                5.5,
            )
            for i, w in enumerate(widths)
        ),
    )


class ConditionTests(unittest.TestCase):
    def test_missing_measurement_is_its_own_cohort(self):
        visit = probe("fhd", "A", 1900, "front")
        t = trial(visit, [92, 0, 88])
        self.assertEqual(
            dict(assignments("bands", t)), {"distance": "1900", "width": "missing"}
        )
        counts = measure([t])
        self.assertEqual(
            (counts["incomplete"], counts["no_face"], counts["extracted"]), (1, 1, 2)
        )
        self.assertEqual(counts["member_target"], 0)
        self.assertIsNone(counts["rejection_target"])
        for widths, name in [([62, 92, 112], "70–<93"), ([78, 93, 120], "93–<132")]:
            self.assertEqual(
                dict(assignments("bands", trial(visit, widths)))["width"], name
            )

    def test_three_frame_issues_need_not_be_three_failed_visits(self):
        t = trial(probe("hd", "A", 2000, "yaw-left"), [128, 129, 131])
        bad = replace(
            t,
            frames=tuple(
                replace(f, extracted=False, phase="landmarks") for f in t.frames
            ),
        )
        counts = measure([bad])
        self.assertEqual(
            (counts["frames"], counts["landmarks"], counts["incomplete"]), (3, 3, 1)
        )

    def test_foreground_and_identity_decision_are_separate(self):
        tie = list(groups("fhd"))[1]
        record = measure([trial(tie, [0, 0, 0])])
        self.assertEqual((record["tie_held"], record["tie_unselected"]), (3, 1))
        self.assertEqual(
            (record["members"], record["nonmembers"], record["explicit_unknown"]),
            (0, 0, 0),
        )
