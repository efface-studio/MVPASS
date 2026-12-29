import hashlib
import unittest
import zlib
from pathlib import Path
from tempfile import TemporaryDirectory

from motion import ATTEMPTS, sequence
from range_replay import render, verify, visits


class EnrollmentRangeTests(unittest.TestCase):
    def test_verify_covers_both_channels_and_capture_order(self):
        with TemporaryDirectory() as folder:
            here = Path(folder)
            grid = bytes(640 * 360 * 2)
            packed = zlib.compress(grid)
            digest = hashlib.sha256()
            rows = []
            for frame in range(82):
                tag = f"00000_{frame:04}"
                rgb = bytes([frame])
                (here / f"{tag}.jpg").write_bytes(rgb)
                (here / f"{tag}.z").write_bytes(packed)
                rows.append(f"{tag}\tenroll\tfhd\tA\t1500\tcontrol\t{frame * 67}\tmesh\n")
                digest.update(rgb)
                digest.update(grid)
            manifest = "".join(rows).encode()
            (here / "frames.tsv").write_bytes(manifest)
            (here / "clips.tsv").write_text(f"00000\t1500\tA\t82\t{digest.hexdigest()}\n")
            digest.update(manifest)
            (here / "checksum").write_text(digest.hexdigest())
            self.assertEqual(verify(here), (1, 82, digest.hexdigest()))
            for name, invalid, issue in [
                ("00000_0000.jpg", b"other", "clip checksum"),
                ("00000_0000.z", zlib.compress(b"x" + grid[1:]), "clip checksum"),
                ("frames.tsv", manifest.replace(b"control", b"other"), "dataset checksum"),
                ("frames.tsv", "".join(rows[:-1]).encode(), "missing frame"),
            ]:
                file = here / name
                original = file.read_bytes()
                file.write_bytes(invalid)
                with self.assertRaisesRegex(ValueError, issue):
                    verify(here)
                file.write_bytes(original)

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
