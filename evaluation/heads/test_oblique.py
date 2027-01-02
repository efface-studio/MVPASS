from unittest import TestCase

from arc_log import scenario
from camera import CAMERAS
from oblique import PAIRINGS, POSES
from produce import visits
from protocol import references


class TransferTests(TestCase):
    def test_no_implicit_pooling(self):
        self.assertEqual(scenario(None), ("stress", ("hd", "fhd")))
        for key, pair in PAIRINGS.items():
            self.assertEqual(scenario(key), ("oblique", pair))
        with self.assertRaises(ValueError):
            scenario("best")

    def test_profiles_and_probes(self):
        self.assertCountEqual((p for pair in PAIRINGS.values() for p in pair), CAMERAS)
        for pair in PAIRINGS.values():
            for profile in pair:
                controls = list(visits("oblique", profile))
                self.assertEqual(controls[:16], list(references(profile, "ABCDGHIJ")))
                self.assertEqual(len(list(visits("arc", profile))), 32)
                samples = controls[16:]
                self.assertCountEqual(
                    ((q.subject, q.mm, q.condition) for q in samples),
                    (
                        (subject, distance, f"yaw-{side}-{angle}")
                        for subject in "ABCDEFGHIJKL"
                        for distance in (1000, 2000)
                        for side in ("left", "right")
                        for angle in (35, 40, 45)
                    ),
                )
                for q in samples:
                    self.assertEqual(q.mode, "probe")
                    self.assertEqual([f.ms for f in q.frames], [0, 100, 200])
                    _, side, degrees = q.condition.split("-")
                    frame = q.frames[1]
                    pose = frame.people[0].pose
                    self.assertEqual(
                        pose.yaw, int(degrees) * (1 if side == "right" else -1)
                    )
                    self.assertNotEqual(pose.roll, 0)
                    self.assertEqual(
                        frame.light, next(p[3] for p in POSES if p[0] == int(degrees))
                    )
