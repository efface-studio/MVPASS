import unittest
from dataclasses import replace

from motion import VISITORS, sequence
from visit_rate import full_rate


class VisitRateTests(unittest.TestCase):
    def test_all_original_arrivals_keep_their_pose_and_timestamps(self):
        clips = [c for c in sequence("fhd") if c.mode == "scan" and c.mm == 2000]
        self.assertEqual("".join(c.subject for c in clips), VISITORS)
        for clip in clips:
            samples = tuple(full_rate(clip))
            self.assertEqual(len(samples), 46)
            self.assertEqual(samples[::3], clip.frames)
            self.assertEqual([s.ms for s in samples], [round(i * 1000 / 30) for i in range(46)])
            self.assertTrue(all(s.people[0].label == clip.subject for s in samples))
            self.assertTrue(all(s.light == clip.frames[0].light for s in samples))

    def test_reject_an_incomplete_or_shifted_original(self):
        clip = next(c for c in sequence("fhd") if c.mm == 2000)
        with self.assertRaisesRegex(ValueError, "complete"):
            tuple(full_rate(replace(clip, frames=clip.frames[:-1])))
        shifted = replace(clip.frames[-1], ms=1499)
        with self.assertRaisesRegex(ValueError, "trajectory"):
            tuple(full_rate(replace(clip, frames=(*clip.frames[:-1], shifted))))


if __name__ == "__main__":
    unittest.main()
