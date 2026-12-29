import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from motion import ATTEMPTS, sequence
from range_replay import render, visits


class EnrollmentRangeTests(unittest.TestCase):
    def test_far_visits_shift_only_projection_distance(self):
        originals = [clip for clip in sequence("fhd") if clip.mode == "enroll" and clip.mm == 1000]
        schedule = list(visits("control", (1500, 2000)))
        self.assertEqual(len(schedule), 2 * len(ATTEMPTS))
        for new, old in zip(schedule, originals * 2, strict=True):
            self.assertEqual(new.subject, old.subject)
            self.assertEqual(len(new.frames), 82)
            for a, b in zip(new.frames, old.frames, strict=True):
                self.assertEqual((a.ms, a.light, a.background), (b.ms, b.light, b.background))
                x, y = a.people[0], b.people[0]
                self.assertEqual((x.x, x.y, x.pose), (y.x, y.y, y.pose))
                self.assertAlmostEqual(x.distance - y.distance, (new.mm - old.mm) / 1000)

    def test_preserve_originals_and_reject_unplanned_targets(self):
        with TemporaryDirectory() as folder:
            here = Path(folder)
            with self.assertRaises(FileExistsError):
                render(here, "control", (1500, 2000))
            for distances in [(), (1500, 1500), (3750,)]:
                with self.assertRaises(ValueError):
                    render(here / "new", "control", distances)
            self.assertFalse((here / "new").exists())


if __name__ == "__main__":
    unittest.main()
