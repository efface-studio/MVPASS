"""A physical device replay remains synthetic; omit private runtime metadata."""

import unittest

from camera import CAMERAS
from compare_phone import validate_run


class PhoneInputTests(unittest.TestCase):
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
            {"frames_per_pass": 2399},
            {"candidate_first": "false"},
            {"dataset": list(self.inputs)[:-1]},
            {"inputs": {**self.inputs, "core-wide": "mismatch"}},
        ):
            with self.assertRaises(ValueError):
                validate_run({**self.info, **change}, self.inputs)
