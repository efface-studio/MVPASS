import unittest

from cue_positions import TRAJECTORIES, bins, exposure_bands
from render import Pose


class PositionTests(unittest.TestCase):
    def test_diagonals_and_small_motion_are_not_summed_as_new_frames(self):
        self.assertEqual(bins(Pose(14, 11)), ())
        self.assertEqual(bins(Pose(15, -12)), ("yaw_positive", "pitch_negative"))
        self.assertEqual(bins(Pose(-15, 12)), ("yaw_negative", "pitch_positive"))

    def test_distinct_clocks_include_the_same_frames_when_times_agree(self):
        for key in TRAJECTORIES:
            high = exposure_bands(key, 30)
            low = exposure_bands(key, 15)
            self.assertEqual(list(high.items())[::2], list(low.items()))
            self.assertEqual((len(high), len(low)), (163, 82))
            self.assertTrue(all(not samples for ms, samples in high.items() if ms <= 1000))
        with self.assertRaisesRegex(ValueError, "frequency"):
            exposure_bands("compact", 25)
