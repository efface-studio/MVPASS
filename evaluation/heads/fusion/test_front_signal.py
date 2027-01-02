import tempfile
import unittest
from pathlib import Path

from admission_trace import plan
from front_signal import LIGHTS, matched, read


class FrontSignalTests(unittest.TestCase):
    def test_same_locations_can_differ_only_by_temporal_confirmation(self):
        key = ("00000", "original", 200)
        a = {key: ("1", "uncertain", "subtle", "relief")}
        b = {key: ("1", "uncertain", "subtle", "subtle")}
        self.assertEqual(next(matched(a, b))[-2:], ("relief", "subtle"))
        with self.assertRaisesRegex(ValueError, "different observation"):
            list(matched(a, {key: ("1", "uncertain", "relief", "relief")}))

    def test_missing_or_duplicated_clock_tick_is_invalid(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "trace"
            data = [
                f"L\tfar-fhd\t{k}_{n:04}\t{mode}\t{round(1000 * n / 15)}\t1\tsubtle\tsubtle\trelief\n"
                for k in plan("far-fhd")
                for mode in LIGHTS
                for n in range(13)
            ]
            path.write_text("".join(data), encoding="ascii")
            self.assertEqual(len(read(path, 15)), 1040)
            for rows in (data[1:], [*data, data[0]]):
                path.write_text("".join(rows), encoding="ascii")
                with self.assertRaises(ValueError):
                    read(path, 15)
