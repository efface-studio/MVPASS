"""Refuse mismatched source frames, reused probes, or relabelled input packets."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from compare_order import INPUTS, RESERVES, input_hash
from eyewear_input import ARMS, TRIALS
from eyewear_review import CONTROLS, variant
from protocol import probe, references


class ReceiptTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.source = Path(directory.name) / "source"
        self.run = Path(directory.name) / "run"
        self.study = "fourth"
        name = "fourth-hd"
        self.index = {f"fourth-{p}": p for p in INPUTS}
        self.receipt = input_hash(self.study, self.index, INPUTS)
        first = next(references("hd", "A"))
        second = probe("hd", "A", 1150, "eyewear", glasses=True)
        self.plan = {(name, "00000"): first, (name, "00001"): second}
        for folder in (self.source, self.run / "input"):
            (folder / name).mkdir(parents=True)
            for (_, visit), row in self.plan.items():
                for i in range(len(row.frames)):
                    changed = folder != self.source and row.mode == "probe"
                    (folder / name / f"{visit}_{i:04}.jpg").write_bytes(
                        b"changed" if changed else b"original"
                    )
        lines = [f"{k} {3 if k == name else 0} {v}" for k, v in self.index.items()]
        (self.run / "generation.log").write_text("\n".join(lines + [self.receipt]))

    def check_packet(self):
        with (
            patch("eyewear_review.packet", return_value=self.index),
            patch("eyewear_review.schedule", return_value=self.plan),
        ):
            return variant(self.source, self.run, self.study)

    def test_check_full_receipt(self):
        self.assertEqual(self.check_packet(), self.index)
        (self.run / "generation.log").write_text(self.receipt)
        with self.assertRaisesRegex(ValueError, "receipt"):
            self.check_packet()

    def test_control_packets_are_distinct_and_exhaustive(self):
        expected = {f"{study}-{arm}" for study in TRIALS for arm in ARMS}
        self.assertEqual(set(CONTROLS), expected)
        receipts = set(CONTROLS.values())
        self.assertEqual(len(receipts), len(expected))
        self.assertTrue(receipts.isdisjoint(v[0] for v in RESERVES.values()))
        for value in receipts:
            self.assertRegex(value, r"^[a-f0-9]{64}$")

    def test_do_not_replace_a_registration(self):
        (self.run / "input/fourth-hd/00000_0001.jpg").write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "substitution"):
            self.check_packet()

    def test_do_not_reuse_a_frame_from_the_original_probe(self):
        (self.run / "input/fourth-hd/00001_0002.jpg").write_bytes(b"original")
        with self.assertRaisesRegex(ValueError, "substitution"):
            self.check_packet()
