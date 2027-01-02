"""Cross-check the final offline package independently of the page builder."""

import csv
import json
import unittest
from statistics import median

from PIL import Image

from assets import HERE
from camera import CAMERAS
from protocol import DISTANCES, VIEWS

ROOT = HERE / "deliver"
ASSETS = ROOT / "assets"


def read(name):
    with (ROOT / "metrics" / f"{name}.csv").open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


class ViewerChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        script = (ASSETS / "cases.js").read_text(encoding="utf-8")
        cls.data = json.loads(
            script.removeprefix("const reportData = ").removesuffix(";\n")
        )
        cls.queries = read("queries")
        cls.observations = read("observations")
        cls.scans = read("scans")
        cls.enrollments = read("enrollments")

    def test_three_frame_visits(self):
        rows = {
            (engine, item["input"]): item
            for engine in ("ap", "an")
            for profile in self.data[engine]["cases"].values()
            for item in profile["rows"]
        }
        frames = {
            (row["engine"], row["camera"], row["frame"]): row
            for row in self.observations
            if row["study"] == "extended" and row["task"] == "probe"
        }
        self.assertEqual(len(rows), 2 * 2 * 12 * len(DISTANCES) * len(VIEWS))
        for q in self.queries:
            if q["study"] != "extended":
                continue
            engine, camera, visit = q["engine"], q["camera"], q["visit"]
            item = rows.pop((engine, f"{camera}/{visit}.jpg"))
            group = self.data[engine]["cases"][camera]
            self.assertEqual(group["member"], q["gallery"])
            self.assertIn(item["id"], group[q["truth"]])
            for key, other in (
                ("id", "subject"),
                ("pose", "condition"),
                ("outcome", "outcome"),
                ("winner", "selected"),
                ("category", "truth"),
            ):
                self.assertEqual(item[key], q[other] or "-")
            self.assertEqual(item["mm"], int(q["mm"]))
            for i in range(3):
                f = frames.pop((engine, camera, f"{visit}_{i:04}"))
                self.assertEqual(item["width"][i], int(f["width_px"] or 0))
                self.assertEqual(item["phase"][i], f["phase"])
                self.assertEqual(item["valid"][i], bool(int(f["extracted"])))
                self.assertAlmostEqual(
                    item["time"][i], float(f["frame_ms"]), delta=0.00501
                )
        self.assertEqual((len(rows), len(frames)), (0, 0))

    def assert_counts(self, values, rows):
        self.assertTrue(rows)
        for field, truth in (
            ("member", "member"),
            ("unseen", "unseen"),
            ("held", "not_in_gallery"),
        ):
            goal = "correct" if truth == "member" else "false_selection"
            outcomes = [r["outcome"] for r in rows if r["truth"] == truth]
            self.assertEqual(values[field], [outcomes.count(goal), len(outcomes)])

    def test_scores_come_from_the_displayed_gallery(self):
        for engine in ("ap", "an"):
            source = ROOT / "metrics" / "raw" / f"{engine}-extended.tsv"
            scores = {}
            with source.open(encoding="utf-8", newline="") as stream:
                for line in csv.reader(stream, delimiter="\t"):
                    if line[0] != "Q":
                        continue
                    _, dataset, visit, roster, labels, _, _, values = line
                    camera = dataset.removeprefix("extended-")
                    if roster != f"reverse-{camera}-650":
                        continue
                    scores[f"{camera}/{visit}.jpg"] = (
                        {}
                        if values == "-"
                        else dict(
                            zip(labels, map(float, values.split(",")), strict=True)
                        )
                    )
            for group in self.data[engine]["cases"].values():
                for row in group["rows"]:
                    self.assertEqual(row["scores"], scores.pop(row["input"]))
            self.assertEqual(scores, {})

    def test_different_camera_and_stress_populations(self):
        for engine in ("ap", "an"):
            trials = [q for q in self.queries if q["engine"] == engine]
            for c in self.data[engine]["camera"]:
                key = c["id"]
                rows = [
                    q for q in trials if q["study"] == "core" and q["camera"] == key
                ]
                self.assertEqual({r["gallery"] for r in rows}, {c["roster"]})
                self.assert_counts(c, rows)
                frames = [
                    f
                    for f in self.observations
                    if f["engine"] == engine
                    and f["study"] == "core"
                    and f["task"] == "probe"
                    and f["camera"] == key
                ]
                self.assertEqual(c["total"], len(frames))
                self.assertEqual(
                    c["detected"], sum(int(f["faces"]) > 0 for f in frames)
                )
                self.assertEqual(
                    c["extracted"], sum(int(f["extracted"]) for f in frames)
                )
                px = [
                    int(f["width_px"])
                    for f in frames
                    if f["mm"] == "2000" and f["width_px"]
                ]
                self.assertEqual(c["width"], median(px) if px else None)
            for scene, values in self.data[engine]["stress"].items():
                self.assert_counts(
                    values,
                    [
                        q
                        for q in trials
                        if q["study"] == "stress" and q["condition"] == scene
                    ],
                )

    def test_recorded_enrollment_and_matching(self):
        for engine in ("ap", "an"):
            name = "ap-rgb" if engine == "ap" else "an-motion"
            trials = {
                name: self.data[engine]["rgb"]["fhd"],
                engine + "-short": self.data[engine]["rgb"]["hd"],
            }
            if engine == "ap":
                trials.update({"ap-" + k: v for k, v in self.data["control"].items()})
            for key, trial in trials.items():
                probes = [
                    q
                    for q in self.scans
                    if q["run"] == key and q["source"] == "reference-650"
                ]
                self.assert_counts(trial, probes)
                enrollment = [r["outcome"] for r in self.enrollments if r["run"] == key]
                self.assertEqual(
                    trial["registration"],
                    [enrollment.count("registered"), len(enrollment)],
                )
                self.assertEqual(
                    trial["unfinished"],
                    [sum(q["outcome"] == "unfinished" for q in probes), len(probes)],
                )
        pairs = self.data["pairs"]
        scans = [r for r in self.scans if r["run"] == "ap-pairs"]
        self.assert_counts(pairs, scans)
        starts = {
            (r["subject"], int(r["mm"])): r
            for r in self.enrollments
            if r["run"] == "ap-pairs"
        }
        for row in pairs["attempts"]:
            start = starts.pop((row["id"], row["mm"]))
            self.assertEqual(row["status"], start["outcome"])
            self.assertEqual(row["elapsed"], int(start["last_input_ms"]))
            own = [
                r
                for r in scans
                if r["source"] == start["source"] and r["truth"] == "member"
            ]
            self.assertEqual(
                sorted(int(r["mm"]) for r in own),
                list(DISTANCES) if start["outcome"] == "registered" else [],
            )
            self.assertEqual(
                row["scans"],
                [
                    {"status": r["outcome"], "elapsed": int(r["last_input_ms"])}
                    for r in sorted(own, key=lambda r: int(r["mm"]))
                ],
            )
        self.assertEqual(starts, {})

    def test_offline_images(self):
        for label in "ABCDEFGHIJKL":
            files = list((ASSETS / "turn" / label).glob("*.webp"))
            self.assertEqual(len(files), 43)
            for path in files:
                with Image.open(path) as im:
                    self.assertEqual(
                        (im.format, im.mode, im.size), ("WEBP", "RGBA", (1176, 672))
                    )
                    im.load()
        for profile in ("hd", "fhd"):
            files = list((ASSETS / "inputs" / profile).glob("*.jpg"))
            self.assertEqual(len(files), 12 * len(VIEWS) * len(DISTANCES))
            camera = CAMERAS[profile]
            for path in files:
                with Image.open(path) as im:
                    self.assertEqual(
                        (im.format, im.size), ("JPEG", (camera.width, camera.height))
                    )
                    im.verify()


if __name__ == "__main__":
    unittest.main()
