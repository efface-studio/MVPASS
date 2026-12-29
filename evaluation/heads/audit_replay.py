"""Verify a complete synthetic iPhone run without mixing it with camera measurements."""

import argparse
import json
import plistlib
import re
from pathlib import Path

from camera import CAMERAS
from compare_safety import audit_stills
from compare_summary import cells
from compare_trials import compare, verify_primary
from evidence import Evidence
from observations import check, number
from verify import verify


def validate(meta, info, hashes):
    check(meta["source"] == "synthetic-replay", "source")
    check(meta["inputs"] == hashes == info["ReplayInputs"], "input fingerprints")
    check(meta["dataset"] == sorted(hashes), "input labels")
    check(meta["frames_per_pass"] == 400 * len(hashes), "frame count")
    check(type(meta["candidate_first"]) is bool, "order")
    check(
        bool(re.fullmatch("[a-f0-9]{64}", meta["build"]))
        and meta["build"] == info["ReplaySource"],
        "build",
    )
    check(
        info["CFBundleIdentifier"] == "studio.efface.facepass.headreplay"
        and "NSCameraUsageDescription" not in info,
        "wrong test app",
    )
    for method in ("before", "after"):
        check(number(meta["elapsed_ms"][method]) > 0, "duration")


def summarize(run, bundle, source):
    meta = json.loads((run / "run.json").read_text())
    info = plistlib.loads((bundle / "Info.plist").read_bytes())
    hashes = {}
    for cam in CAMERAS:
        label = "core-" + cam
        hashes[label] = verify(source / label)
    validate(meta, info, hashes)
    report = {"run": meta, "release_authorized": False}
    paired = []
    for side in ("before", "after"):
        evidence = Evidence(run / (side + ".tsv"), "core")
        check(bool(evidence.singles), "missing single-person controls")
        paired.append(verify_primary(evidence))
        counts, incidents = audit_stills(evidence)
        report[side] = {"all_galleries": counts, "incidents": incidents}
    measured = list(cells(compare("iphone-replay", "core", *paired)))
    report["fixed_gallery"] = measured
    report["unsafe_choices"] = len(report["after"]["incidents"])
    report["below_minimum"] = [
        [item["camera"], item["cohort"]]
        for item in measured
        if not item["after_meets_95"]
    ]
    report["missed"] = sum(
        item["after_total"] - item["after_correct"] for item in measured
    )
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("run", type=Path)
    parser.add_argument("app", type=Path)
    parser.add_argument("inputs", type=Path)
    args = parser.parse_args()
    result = summarize(args.run, args.app, args.inputs)
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))
    if result["unsafe_choices"] or result["below_minimum"]:
        raise SystemExit(2)
