"""Reject resampling that hides first-sweep failures or changes successful visits."""

import unittest
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory

from enrollment_continue import front_marks, join_times, paired, verify_file
from fusion.admission_trace import Attempt


class ContinuedRegistration(unittest.TestCase):
    visit = (15, "light-original", 1500, "00000")

    def test_late_frontal_observation_does_not_inflate_continuous_capture(self):
        for third, expected in ((1150, "continuous"), (1151, "discontinuous")):
            lines = []
            for index, tick in enumerate((500, 600, third), 1):
                lines.extend([f"T\ta\tb\tc\td\t{tick}", f"D\ta\tb\tc\t{index},0,0,0,0"])
            lines.append(
                "E\tfar-laps-fhd\t00000\tlight-original\t-\tregistered\tA\t6600\t0"
            )
            evidence = front_marks(lines)
            row = self.compare(self.observed, self.completed)
            mark = {
                "dataset": "far-laps-fhd",
                "scenario": "light-original",
                "visit": "00000",
                "mm": "1500",
                "capture": "registered",
                "ms1": "500",
                "ms2": "600",
                "ms3": str(third),
                "timing": expected,
                "completed_and_continuous": str(int(expected == "continuous")),
            }
            join_times([row], [mark], evidence)
            self.assertEqual(row["front_continuous"], int(expected == "continuous"))
            self.assertEqual(row["registered"], 1)
            mark["ms3"] = "999"
            with self.assertRaises(ValueError):
                join_times([row], [mark], evidence)

    observed = Attempt(
        "far-fhd",
        "00000",
        "light-original",
        "",
        "unfinished",
        "",
        5400,
        0,
        0,
        (3, 2, 3, 3, 3),
        "",
    )
    completed = replace(
        observed,
        dataset="far-laps-fhd",
        state="registered",
        elapsed=6600,
        after="A",
        samples=(3,) * 5,
    )

    def compare(self, before, after):
        return paired({self.visit: before}, {self.visit: after})[0]

    def test_distinguish_five_second_target_from_second_sweep(self):
        row = self.compare(self.observed, self.completed)
        self.assertEqual((row["added"], row["registered"], row["within_5s"]), (1, 1, 0))
        for time, within in [(5000, 1), (5033, 0)]:
            visit = replace(self.completed, elapsed=time)
            row = self.compare(visit, visit)
            self.assertEqual(
                (row["added"], row["first_sweep"], row["within_5s"]), (0, 1, within)
            )
        empty = self.compare(self.observed, replace(self.observed, elapsed=10200))
        self.assertEqual(
            (empty["registered"], empty["unfinished"], empty["lacking"]), (0, 1, "left")
        )

    def test_do_not_promote_unfinished_or_replace_completed_prefix(self):
        for time in (5400, 10201):
            with self.assertRaises(ValueError):
                self.compare(self.observed, replace(self.completed, elapsed=time))
        with self.assertRaises(ValueError):
            self.compare(replace(self.completed, elapsed=4000), self.completed)
        with self.assertRaises(ValueError):
            paired({self.visit: self.observed}, {})

    def test_control_never_becomes_success(self):
        for name in ("plane", "absent", "rgb"):
            key = (15, "negative-" + name, 1500, "00000")
            row = paired({key: self.observed}, {key: self.completed})[0]
            self.assertEqual((row["added"], row["control"], row["unsafe"]), (0, 1, 1))

    def test_substituted_recording_is_rejected(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "proof.tsv"
            path.write_text("changed")
            with self.assertRaises(ValueError):
                verify_file(path, "0" * 64)
