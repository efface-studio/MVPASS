"""All arms are defined before replay, including people outside the gallery."""

import unittest
from dataclasses import replace

from compare_order import INPUTS
from eyewear_input import ARMS, TRIALS, exposure
from produce import visits


class EyewearInputTests(unittest.TestCase):
    def test_only_glasses_orientation_and_declared_lighting_differ(self):
        for study, (module, _) in TRIALS.items():
            (target,) = (s for s in module.SCHEDULE if s[5])
            for camera in INPUTS:
                samples = [v for v in visits(study, camera) if v.condition == target[0]]
                self.assertEqual([v.subject for v in samples], list(module.VISITORS))
                for visit in samples:
                    for frame in visit.frames:
                        original = frame.people[0]
                        changed = {
                            arm: exposure(frame, target[2:5], arm) for arm in ARMS
                        }
                        no_frame = replace(original.pose, glasses=False)
                        self.assertEqual(
                            changed["bare"],
                            replace(frame, people=(replace(original, pose=no_frame),)),
                        )
                        front = changed["front"].people[0].pose
                        self.assertTrue(front.glasses)
                        self.assertLessEqual(
                            max(abs(front.yaw), abs(front.pitch), abs(front.roll)), 1
                        )
                        for arm, pose in [
                            ("front", front),
                            ("front-bare", replace(front, glasses=False)),
                            ("side-light", original.pose),
                            ("front-side-light", front),
                        ]:
                            light = frame.light
                            if arm.endswith("side-light"):
                                light = changed["side-light"].light
                                self.assertNotEqual(frame.light, light)
                            self.assertEqual(
                                changed[arm],
                                replace(
                                    frame,
                                    light=light,
                                    people=(replace(original, pose=pose),),
                                ),
                            )

    def test_no_unannounced_control_or_registration_change(self):
        first = next(visits("fourth", "hd")).frames[0]
        with self.assertRaisesRegex(ValueError, "only for eyewear"):
            exposure(first, (0, 0, 0), "front")
        with self.assertRaisesRegex(ValueError, "unknown condition"):
            exposure(first, (0, 0, 0), "unplanned")
