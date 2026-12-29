import unittest

from audit_replay import validate


class ReplayBundleTest(unittest.TestCase):
    def setUp(self):
        self.hashes = {"core-hd": "c" * 64}
        self.info = {
            "CFBundleIdentifier": "studio.efface.facepass.headreplay",
            "ReplayInputs": self.hashes,
            "ReplaySource": "a" * 64,
        }
        self.meta = {
            "dataset": ["core-hd"],
            "candidate_first": False,
            "build": self.info["ReplaySource"],
            "inputs": self.hashes,
            "source": "synthetic-replay",
            "frames_per_pass": 400,
            "elapsed_ms": {"before": 2400, "after": 3000},
        }

    def test_both_orders(self):
        for order in (True, False):
            validate({**self.meta, "candidate_first": order}, self.info, self.hashes)

    def test_ignore_no_missing_or_foreign_input(self):
        for field, wrong in (
            ("dataset", []),
            ("candidate_first", "false"),
            ("inputs", {"core-hd": "x" * 64}),
            ("frames_per_pass", 399),
            ("source", "camera"),
            ("build", "b" * 64),
            ("elapsed_ms", {"before": 1, "after": float("nan")}),
        ):
            with self.subTest(field), self.assertRaises(ValueError):
                validate({**self.meta, field: wrong}, self.info, self.hashes)

    def test_reject_non_replay_apps(self):
        for key in ("NSCameraUsageDescription", "CFBundleIdentifier"):
            with self.subTest(key), self.assertRaises(ValueError):
                validate(self.meta, {**self.info, key: "live"}, self.hashes)
