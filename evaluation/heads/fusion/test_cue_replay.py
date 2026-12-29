import unittest
import zlib
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from cue_replay import frames
from cue_sweep import compact_pose
from range_replay import visits


class CueReplayTests(unittest.TestCase):
    def test_earlier_observations_are_reused_at_both_frame_rates(self):
        clip = next(visits("control", (1500,)))
        with TemporaryDirectory() as folder:
            parent = Path(folder)
            dense, half = parent / "dense", parent / "half"
            for n in range(16):
                (parent / f"00000_{n:04}.jpg").write_bytes(f"original-{n}".encode())
                (parent / f"00000_{n:04}.z").write_bytes(zlib.compress(b"native"))

            def synthetic(_, step, label):
                return label.encode("ascii"), str(step.ms).encode("ascii")

            def smaller(_, step, label):
                self.assertEqual(step.people[0].pose, compact_pose(step.ms / 1000))
                return label.encode("ascii"), str(step.people[0].pose.yaw).encode("ascii")

            with (
                patch("cue_replay.render_sample", side_effect=synthetic),
                patch("rate_replay.render_sample", side_effect=synthetic),
            ):
                hashes = frames(clip, "00000", parent, dense, half)
            self.assertEqual(len(set(hashes)), 3)
            alternate = parent / "compact"
            with (
                patch("cue_replay.render_sample", side_effect=smaller),
                patch("rate_replay.render_sample", side_effect=synthetic),
            ):
                other = frames(clip, "00000", parent, alternate, parent / "slow", path="compact")
            self.assertEqual(hashes[0], other[0])
            self.assertNotEqual(hashes[1], other[1])
            self.assertNotEqual(hashes[2], other[2])
            for n in range(163):
                picture = dense / f"00000_{n:04}.jpg"
                if n % 2:
                    label = f"admission/fhd30/v1/1500/A/{n}"
                else:
                    label = f"original-{n // 2}" if n <= 30 else f"admission/v1/1500/A/{n // 2}"
                    for ext in ("jpg", "z"):
                        self.assertTrue(
                            (half / f"00000_{n // 2:04}.{ext}").samefile(
                                picture.with_suffix("." + ext)
                            )
                        )
                self.assertEqual(picture.read_text(), label)
                self.assertEqual((alternate / picture.name).read_text(), label)
