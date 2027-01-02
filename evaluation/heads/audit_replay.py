"""Verify a complete synthetic iPhone run without mixing it with camera measurements."""

import argparse
import json
import plistlib
import re
from collections import defaultdict
from pathlib import Path

from compare_rosters import cell, fresh, paired_fresh
from compare_safety import audit_stills
from compare_summary import cells
from compare_trials import compare, verify_primary
from evidence import Evidence
from iphone.package_replay import STUDIES
from observations import check, number
from produce import visits
from scale_evidence import ScaleEvidence
from verify import verify


def validate(meta, info, hashes):
    check(meta["source"] == "synthetic-replay", "source")
    check(meta["inputs"] == hashes == info["ReplayInputs"], "input fingerprints")
    check(meta["dataset"] == sorted(hashes), "input labels")
    study = info.get("ReplayStudy", "core")
    check(study in STUDIES, "study")
    cameras, frames = STUDIES[study]
    check(
        bool(hashes) and set(hashes) <= {f"{study}-{cam}" for cam in cameras},
        "profiles",
    )
    check(meta["frames_per_pass"] == frames * len(hashes), "frame count")
    if "ReplayStudy" in info or "study" in meta or "input_sequence" in meta:
        check(meta.get("study") == info.get("ReplayStudy") == study, "study mismatch")
        check(
            meta.get("input_sequence")
            == sorted(hashes, reverse=meta["candidate_first"] is True),
            "input sequence",
        )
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


def verify_packaged_inputs(bundle, source, labels):
    """Compare the app's actual JPEGs and schedule to the verified render.

    A reference checksum also covers depth for core-fhd. Those depth files are
    deliberately absent from this static replay, so check the copied subset.
    """
    root = bundle / "Inputs"
    check(root.is_dir() and not root.is_symlink(), "missing bundle inputs")
    check({item.name for item in root.iterdir()} == set(labels), "bundle cameras")
    for label in labels:
        original, packaged = source / label, root / label
        check(packaged.is_dir() and not packaged.is_symlink(), "bundle folder")
        schedule = (original / "frames.tsv").read_text(encoding="ascii").splitlines()
        expected = {"frames.tsv", *(row.split("\t", 1)[0] + ".jpg" for row in schedule)}
        check(
            {item.name for item in packaged.iterdir()} == expected, "bundle inventory"
        )
        for name in expected:
            item = packaged / name
            check(item.is_file() and not item.is_symlink(), "bundle input type")
            check(item.read_bytes() == (original / name).read_bytes(), "bundle input")


def source_order(path, study, sequence):
    """Read the actual frame order. Do not infer a reverse run from metadata."""
    expected = (
        (label, f"{i:05}_{j:04}")
        for task in ("reference", "probe")
        for label in sequence
        for i, visit in enumerate(visits(study, label.split("-", 1)[1]))
        if visit.mode == task
        for j in range(len(visit.frames))
    )
    with path.open(encoding="utf-8") as stream:
        for row in stream:
            if row.startswith("F\t"):
                fields = row.split("\t", 3)
                check(tuple(fields[1:3]) == next(expected, None), "input order")
    check(next(expected, None) is None, "truncated frames")


def expanded_report(data, study):
    before, after = data
    check(before.rosters == after.rosters, "gallery mismatch")
    check(before.queries.keys() == after.queries.keys(), "probe mismatch")
    if study == "third":
        a, b = fresh(before), fresh(after)
        check(all(v["same_gallery"] for v in paired_fresh(a, b)), "fresh gallery")
        return [
            {
                "camera": y["camera"],
                "cohort": y["cohort"],
                "before_correct": x["hits"],
                "before_total": x["total"],
                "after_correct": y["hits"],
                "after_total": y["total"],
                "after_meets_95": y["meets_95"],
            }
            for x, y in zip(a.cells, b.cells, strict=True)
            if y["total"]
        ]

    # One scene is compared with multiple rosters. Its camera and its
    # membership in the particular roster decide the denominator.
    def partition(evidence):
        groups = defaultdict(list)
        for q in evidence.queries.values():
            kind = "member" if q.category == "member" else "outside"
            groups[q.visit.profile, kind].append(q)
        return groups

    earlier, later = partition(before), partition(after)
    check(earlier.keys() == later.keys(), "scale groups")
    measured = []
    for (camera, cohort), subset in sorted(later.items()):
        x, y = cell(earlier[camera, cohort]), cell(subset)
        check(x["total"] == y["total"], "scale totals")
        measured.append(
            {
                "camera": camera,
                "cohort": cohort,
                "before_correct": x["hits"],
                "before_total": x["total"],
                "after_correct": y["hits"],
                "after_total": y["total"],
                "after_meets_95": y["meets_95"],
            }
        )
    check(len(measured) == 6, "missing comparison cohort")
    return measured


def summarize(run, bundle, source):
    check(
        not any(p.name.startswith(".partial-") for p in (run, run.resolve())),
        "incomplete replay",
    )
    meta = json.loads((run / "run.json").read_text())
    info = plistlib.loads((bundle / "Info.plist").read_bytes())
    executable = bundle / "MovePassReplay"
    check(
        info.get("CFBundleExecutable") == executable.name
        and executable.is_file()
        and not executable.is_symlink()
        and executable.stat().st_size > 0,
        "missing replay executable",
    )
    hashes = {}
    study = info.get("ReplayStudy", "core")
    check(study in STUDIES, "study")
    cameras, _ = STUDIES[study]
    for cam in cameras:
        label = f"{study}-{cam}"
        hashes[label] = verify(source / label)
    validate(meta, info, hashes)
    verify_packaged_inputs(bundle, source, hashes)
    report = {"run": meta, "release_authorized": False}
    paired = []
    for side in ("before", "after"):
        path = run / (side + ".tsv")
        sequence = meta.get("input_sequence", meta["dataset"])
        source_order(path, study, sequence)
        evidence = (
            ScaleEvidence(path) if study == "scale" else Evidence(path, study, cameras)
        )
        check(bool(evidence.singles), "missing single-person controls")
        paired.append(verify_primary(evidence) if study == "core" else evidence)
        counts, incidents = audit_stills(evidence)
        report[side] = {"all_galleries": counts, "incidents": incidents}
    if study == "core":
        measured = list(cells(compare("iphone-replay", "core", *paired)))
    else:
        measured = expanded_report(paired, study)
    report["scale_by_camera" if study == "scale" else "fixed_gallery"] = measured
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
