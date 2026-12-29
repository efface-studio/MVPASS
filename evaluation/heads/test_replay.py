"""Validator fixtures exercise missing and duplicated trials, including damaged TSVs."""

import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from evidence import Evidence
from observations import schedule
from protocol import probe
from traces import trace


class ReplayTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.file = Path(folder.name) / "data.tsv"

    def write(self, rows):
        self.file.write_text("".join("\t".join(map(str, row)) + "\n" for row in rows))

    @staticmethod
    def static_rows():
        ids = {}
        for (dataset, tag), v in schedule("smoke", ["fhd"]).items():
            for i, step in enumerate(v.frames):
                yield ["F", dataset, f"{tag}_{i:04}", 1, 200, 900, "ok", 1, 1, 0.9, 12]
            if v.mode == "reference":
                src = f"fhd-{v.mm}"
                ids[src] = ids.get(src, "") + v.subject
                yield ["R", dataset, tag, src, ids[src], "registered"]
            else:
                for src, labels in ids.items():
                    yield ["Q", dataset, tag, src, labels, "unknown", "-", "0,0,0,0"]

    def test_two_galleries_one_visit_denominator(self):
        rows = list(self.static_rows())
        self.write(rows)
        e = Evidence(self.file, "smoke")
        self.assertEqual(len(e.queries), 60)
        self.assertEqual(len(e.select()), 30)
        self.write(rows[:-1])
        with self.assertRaisesRegex(ValueError, "missing queries"):
            Evidence(self.file, "smoke")
        self.write(rows + [rows[-1]])
        with self.assertRaisesRegex(ValueError, "duplicate"):
            Evidence(self.file, "smoke")

    def test_unusable_frames_cannot_produce_a_completed_comparison(self):
        rows = list(self.static_rows())
        rows[-3][7] = 0
        self.write(rows)
        with self.assertRaisesRegex(ValueError, "missing samples"):
            Evidence(self.file, "smoke")

    def paired(self, change):
        v = probe("fhd", "A", 650, "repeat")
        data = "laps-fhd"
        enroll = "00000"
        scan = "00001"
        name = "paired-A-650"
        plan = {
            (data, enroll): replace(v, mode="enroll"),
            (data, scan): replace(v, mode="scan", mm=1000),
        }
        rows = []
        for tag, values, probes in [
            (enroll, [100, 100], ["-", "registered", "-", "A"]),
            (scan, [-1, -1], ["A", "match", "A", "A"]),
        ]:
            for i, step in enumerate(v.frames):
                rows.append(
                    [
                        "T",
                        data,
                        f"{tag}_{i:04}",
                        "mesh",
                        name,
                        step.ms,
                        1,
                        *values,
                        "-",
                        "trial",
                        18,
                    ]
                )
            rows.append(
                ["M", data, tag, "mesh", name, *probes[:3], v.frames[-1].ms, probes[3]]
            )
        self.write(change(rows))
        with patch("traces.schedule", return_value=plan):
            return trace(self.file, "laps", "mesh", paired=True)

    def test_all_enrolled_galleries_require_replays(self):
        clips, _ = self.paired(lambda rows: rows)
        self.assertEqual(clips[-1].query().outcome, "correct")
        with self.assertRaisesRegex(ValueError, "missing camera visit"):
            self.paired(lambda rows: rows[:4])

    def test_corrupted_elapsed_time_or_forged_winner(self):
        with self.assertRaisesRegex(ValueError, "timestamp"):
            self.paired(lambda rows: rows[:1] + rows[2:])

        def forge(rows):
            rows[-1][7] = "B"
            return rows

        with self.assertRaisesRegex(ValueError, "visit decision"):
            self.paired(forge)

    def test_unfinished_must_reach_last_frame(self):
        def cut(rows):
            rows[-1][6:9] = ["unfinished", "-", rows[-3][5]]
            return rows[:-2] + [rows[-1]]

        with self.assertRaisesRegex(ValueError, "truncated"):
            self.paired(cut)
