"""A physical device replay remains synthetic; omit private runtime metadata."""

import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from camera import CAMERAS
from compare_phone import device_proof, device_runs, scored_digest, timing, validate_run


class PhoneInputTests(unittest.TestCase):
    def test_scored_proof_preserves_the_exact_value_and_ignores_order(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "sample.tsv"
            path.write_bytes(b"Q\tB\t0.200\nF\t1\nQ\tA\t0.300\n")
            first = scored_digest(path, 2)
            path.write_bytes(b"Q\tA\t0.300\nQ\tB\t0.200\n")
            self.assertEqual(first, scored_digest(path, 2))
            path.write_bytes(b"Q\tA\t0.301\nQ\tB\t0.200\n")
            self.assertNotEqual(first, scored_digest(path, 2))
            with self.assertRaises(ValueError):
                scored_digest(path, 3)

    def test_triplet_elapsed_is_a_visit_sum_and_nearest_rank(self):
        trials = {
            (cam, i): SimpleNamespace(
                frames=[SimpleNamespace(ms=ms) for ms in (20, 30, i)]
            )
            for cam in CAMERAS
            for i in range(120)
        }
        rows = list(timing(trials))
        self.assertEqual(len(rows), 7)
        self.assertEqual(
            rows[-1], {"camera": "all", "visits": 720, "mean_ms": 109.5, "p95_ms": 163}
        )
        trials["hd", 0].frames.pop()
        with self.assertRaises(ValueError):
            list(timing(trials))
        del trials["hd", 0]
        with self.assertRaises(ValueError):
            list(timing(trials))

    def test_declared_order_must_match_observed_frame_order(self):
        run = SimpleNamespace(input_sequence=("core-wide", "core-hd"))
        raw = SimpleNamespace(frames=[("core-hd", 1), ("core-wide", 2)])
        with self.assertRaisesRegex(ValueError, "phone sequence"):
            device_proof(run, raw, {})

    def setUp(self):
        self.inputs = {f"core-{p}": str(i) for i, p in enumerate(CAMERAS)}
        self.info = {
            "inputs": self.inputs,
            "candidate_first": False,
            "frames_per_pass": 2400,
            "dataset": list(self.inputs),
            "source": "synthetic-replay",
            "unrelated": "never export this field",
        }

    def test_replay_order_is_the_only_returned_metadata(self):
        self.assertEqual(validate_run(self.info, self.inputs), "baseline-first")
        self.assertEqual(
            validate_run({**self.info, "candidate_first": True}, self.inputs),
            "candidate-first",
        )

    def test_no_wrong_source_partial_run_or_changed_inputs(self):
        for change in (
            {"source": "live"},
            {"study": "fourth"},
            {"input_sequence": list(self.inputs)[:-1]},
            {"frames_per_pass": 2399},
            {"candidate_first": "false"},
            {"dataset": list(self.inputs)[:-1]},
            {"inputs": {**self.inputs, "core-wide": "mismatch"}},
        ):
            with self.assertRaises(ValueError):
                validate_run({**self.info, **change}, self.inputs)

    def test_series_are_disjoint_even_when_order_is_the_same(self):
        locks = [
            ("V1", "a" * 40, "d" * 40, "7" * 64),
            ("C3a", "b" * 40, "e" * 40, "9" * 64),
        ]
        with tempfile.TemporaryDirectory() as folder:
            entries = []
            for label, revision, _, build in locks:
                path = Path(folder) / label
                path.mkdir()
                (path / "run.json").write_text(
                    json.dumps({**self.info, "build": build})
                )
                entries.append((path, revision))
            runs = device_runs(entries, self.inputs, locks)
            self.assertEqual(
                [r.version for r in runs], ["V1-baseline-first", "C3a-baseline-first"]
            )
            for values, cert in (
                (entries, ()),
                (entries, locks[:1]),
                (entries + entries, locks),
                (entries, [locks[0], ("V1", *locks[1][1:])]),
                (entries, [locks[0], (*locks[1][:-1], "0" * 64)]),
                (entries, [locks[0], (*locks[1][:-1], locks[0][-1])]),
            ):
                with self.assertRaises(ValueError):
                    device_runs(values, self.inputs, cert)
            legacy = device_runs(entries[:1], self.inputs)
            self.assertEqual(legacy[0].version, "baseline-first")
