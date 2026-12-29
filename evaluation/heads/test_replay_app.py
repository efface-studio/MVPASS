import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from audit_replay import source_order, validate
from iphone.package_replay import collect
from produce import visits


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

    def test_additional_studies_have_distinct_frame_budgets(self):
        for study, size in (("third", 180), ("scale", 291)):
            with self.subTest(study):
                hashes = {f"{study}-{camera}": "e" * 64 for camera in ("hd", "fhd")}
                app = {**self.info, "ReplayStudy": study, "ReplayInputs": hashes}
                run = {
                    **self.meta,
                    "inputs": hashes,
                    "dataset": sorted(hashes),
                    "study": study,
                    "frames_per_pass": size * len(hashes),
                    "candidate_first": True,
                    "input_sequence": sorted(hashes, reverse=True),
                }
                validate(run, app, hashes)
                for field, wrong in (
                    ("study", "core"),
                    ("input_sequence", sorted(hashes)),
                    ("frames_per_pass", 400 * len(hashes)),
                ):
                    with self.assertRaises(ValueError):
                        validate({**run, field: wrong}, app, hashes)

    def test_recorded_stream_must_match_order_and_cover_every_frame(self):
        with TemporaryDirectory() as directory:
            target = Path(directory) / "frames.tsv"
            sequence = ["scale-hd", "scale-fhd"]
            stream = [
                f"F\t{label}\t{i:05}_{j:04}\t1\n"
                for task in ("reference", "probe")
                for label in sequence
                for i, visit in enumerate(visits("scale", label.split("-")[1]))
                if task == visit.mode
                for j in range(len(visit.frames))
            ]
            self.assertEqual(len(stream), 582)
            target.write_text("".join(stream))
            source_order(target, "scale", sequence)
            with self.assertRaises(ValueError):
                source_order(target, "scale", sequence[::-1])
            for wrong in (stream[1:], stream[:-1], stream + stream[-1:]):
                target.write_text("".join(wrong))
                with self.assertRaises(ValueError):
                    source_order(target, "scale", sequence)

    def test_only_disclosed_profiles_are_packaged(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            for study, profiles in (
                ("unpublished", ["hd"]),
                ("scale", ["five"]),
                ("third", ["hd", "hd"]),
            ):
                with self.subTest(study), self.assertRaises(ValueError):
                    collect(root / "Bench.app", root, profiles, study)
            self.assertFalse(list(root.iterdir()))

    def test_order_and_camera_marker_must_be_present_together(self):
        for key, value in (("study", "core"), ("input_sequence", ["core-hd"])):
            with self.subTest(key), self.assertRaises(ValueError):
                validate({**self.meta, key: value}, self.info, self.hashes)

    def test_reject_non_replay_apps(self):
        for key in ("NSCameraUsageDescription", "CFBundleIdentifier"):
            with self.subTest(key), self.assertRaises(ValueError):
                validate(self.meta, {**self.info, key: "live"}, self.hashes)
