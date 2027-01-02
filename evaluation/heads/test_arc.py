"""The sweep augments references only and never replaces a difficult query."""

import unittest

from arc import sweep_references
from produce import visits
from protocol import references


class ArcTests(unittest.TestCase):
    def test_reference_only_coverage(self):
        for profile in ("hd", "fhd"):
            arc = list(visits("arc", profile))
            self.assertEqual(len(arc), 32)
            self.assertEqual(
                {(v.subject, v.mm, v.condition) for v in arc},
                {
                    (subject, mm, direction)
                    for subject in "ABCDGHIJ"
                    for mm in (650, 1000)
                    for direction in ("viewL", "viewR")
                },
            )
            self.assertEqual({v.profile for v in arc}, {profile})
            self.assertEqual({v.mode for v in arc}, {"reference"})
            self.assertEqual({v.condition for v in references(profile)}, {"five"})

    def test_order_and_time(self):
        for v in sweep_references("hd"):
            self.assertEqual([frame.ms for frame in v.frames], [0, 100, 200, 300, 400])
            sign = -1 if v.condition == "viewL" else 1
            for frame, degrees in zip(v.frames, (20, 25, 30, 35, 40), strict=True):
                self.assertEqual(len(frame.people), 1)
                person = frame.people[0]
                self.assertEqual(person.label, v.subject)
                self.assertEqual(person.pose.yaw, sign * degrees)
                self.assertEqual(person.pose.pitch, 0)
                self.assertEqual(person.distance, v.mm / 1000)

    def test_unmeasured_cameras_are_not_silently_added(self):
        with self.assertRaises(ValueError):
            list(sweep_references("unspecified"))
