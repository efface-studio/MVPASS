import unittest
from dataclasses import replace

from camera import CAMERAS
from motion import sweep
from range_replay import visits
from rate_replay import full_rate


class CaptureRateTests(unittest.TestCase):
    def test_never_resample_or_replace_existing_exposures(self):
        plans = list(visits("control", (1500, 2000)))
        self.assertEqual(len(plans), 16)
        for plan in plans:
            frames = list(full_rate(plan))
            self.assertEqual(len(frames), 163)
            self.assertEqual(frames[-1].ms, 5400)
            self.assertEqual(tuple(frames[::2]), plan.frames)
            for index, step in enumerate(frames):
                self.assertEqual(CAMERAS["fhd"].stamp(index), step.ms)
                person = step.people[0]
                self.assertEqual(person.label, plan.subject)
                self.assertEqual(person.pose, sweep(step.ms / 1000))
                self.assertLessEqual(abs(person.distance - plan.mm / 1000), 0.0041)

    def test_never_mix_profiles_or_move_original_samples(self):
        clip = next(visits("control", (1500,)))
        with self.assertRaisesRegex(ValueError, "schedule"):
            list(full_rate(replace(clip, profile="fast")))
        changed = (replace(clip.frames[0], ms=10), *clip.frames[1:])
        with self.assertRaisesRegex(ValueError, "time alignment"):
            list(full_rate(replace(clip, frames=changed)))


if __name__ == "__main__":
    unittest.main()
