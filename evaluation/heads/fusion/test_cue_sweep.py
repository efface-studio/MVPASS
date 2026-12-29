import math
import unittest
from dataclasses import replace
from itertools import pairwise

from cue_sweep import compact_arc, compact_pose, elapsed_arc, guided_pose
from motion import sweep


class CueTests(unittest.TestCase):
    def test_smaller_turn_has_one_forward_pass_at_both_sampling_rates(self):
        for t, fraction in ((1.5, 0), (2.4, 0.25), (3.2, 0.5), (4.0, 0.75), (4.9, 1)):
            self.assertAlmostEqual(compact_arc(t), fraction * math.tau)
        for i, j in pairwise(range(5401)):
            t = i / 1000
            self.assertLessEqual(compact_arc(t), compact_arc(j / 1000))
            a, b = compact_pose(t), compact_pose(j / 1000)
            self.assertLess(math.hypot(a.yaw - b.yaw, a.pitch - b.pitch) * 1000, 61)
        for step in (1, 2):
            times = [round(n * 1000 / 30) / 1000 for n in range(0, 163, step)]
            for t in times:
                old, new = sweep(t), compact_pose(t)
                if t <= 1 or t == 5.4:
                    self.assertEqual(old, new)
                self.assertEqual(new, replace(old, yaw=new.yaw, pitch=new.pitch))
                self.assertLessEqual(abs(new.yaw), 17.6)
                self.assertLessEqual(abs(new.pitch), 16.4)
            for side in (-1, 1):
                self.assertGreater(
                    sum(compact_pose(t).pitch * side >= 12 for t in times),
                    sum(guided_pose(t).pitch * side >= 12 for t in times),
                )

    def test_full_oval_instead_of_turning_during_entry(self):
        for t, angle in ((1.6, 0), (2.45, 0.25), (3.2, 0.5), (3.95, 0.75), (4.8, 1)):
            self.assertAlmostEqual(elapsed_arc(t), angle)
            pose = guided_pose(t)
            self.assertAlmostEqual(
                pose.yaw - 0.6 * math.sin(3 * t), 23 * math.cos(math.tau * angle)
            )
            self.assertAlmostEqual(
                pose.pitch - 0.4 * math.cos(4 * t), 16 * math.sin(math.tau * angle)
            )

    def test_first_second_and_expression_are_identical(self):
        for n in range(163):
            t = round(n * 1000 / 30) / 1000
            original, new = sweep(t), guided_pose(t)
            if t <= 1 or t == 5.4:
                self.assertEqual(new, original)
            self.assertEqual(new, replace(original, yaw=new.yaw, pitch=new.pitch))

    def test_continuous_direction_and_bounded_speed(self):
        for i, j in pairwise(range(5401)):
            self.assertLessEqual(elapsed_arc(i / 1000), elapsed_arc(j / 1000))
            a, b = guided_pose(i / 1000), guided_pose(j / 1000)
            self.assertLess(math.hypot(a.yaw - b.yaw, a.pitch - b.pitch) * 1000, 63)
