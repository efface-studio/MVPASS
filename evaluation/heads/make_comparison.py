"""Render an offline companion to a complete #444 archive."""

import argparse
import json
import os
import shutil
import tempfile
from dataclasses import asdict
from pathlib import Path

from compare_export import export, manifest
from compare_plan import Candidate, Inputs
from compare_rollup import Report
from observations import check

CODE = Path(__file__).resolve().parent


def load_manifest(path):
    records = json.loads(path.read_text(encoding="utf-8"))
    for desc in records:
        check(
            set(desc)
            - {
                "motion_commit",
                "partial",
                "scale_commit",
                "repeats",
                "direct",
                "independent",
                "mixed",
                "repeat_scale_mixed",
                "gallery_revisions",
                "enrollment_commit",
                "deferred_commit",
                "continuation_commit",
                "repeat_core_mixed",
            }
            == {"platform", "version", "commit", "studies", "sessions"},
            "manifest fields",
        )
        check(
            all(
                isinstance(desc.get(name, []), list)
                for name in (
                    "studies",
                    "sessions",
                    "repeats",
                    "independent",
                    "mixed",
                    "gallery_revisions",
                )
            ),
            "manifest lists",
        )
        yield Candidate(
            desc["platform"],
            desc["version"],
            desc["commit"],
            tuple(desc["studies"]),
            tuple(desc["sessions"]),
            desc.get("motion_commit"),
            desc.get("partial", False),
            desc.get("scale_commit"),
            tuple(desc.get("repeats", [])),
            desc.get("direct", False),
            tuple(desc.get("independent", [])),
            tuple(desc.get("mixed", [])),
            desc.get("repeat_scale_mixed", False),
            tuple(desc.get("gallery_revisions", [])),
            desc.get("enrollment_commit"),
            desc.get("deferred_commit"),
            desc.get("continuation_commit"),
            desc.get("repeat_core_mixed", False),
        )


def save_manifest(path, candidates):
    """Only test revisions and study labels. Phone locations are kept local."""
    items = list(candidates)
    check(all(type(c) is Candidate for c in items), "expected a static candidate")
    with path.open("x", encoding="utf-8") as target:
        json.dump([asdict(c) for c in items], target, indent=2)
        target.write("\n")
    check(list(load_manifest(path)) == items, "candidate plan could not round-trip")


def package(
    original: Path, root: Path, candidates, viewer: Path, phones=(), phone_builds=()
):
    target = viewer / "comparison"
    if target.exists() or target.is_symlink():
        raise FileExistsError(target)
    for name in ("index.html", "assets/mvpass.svg", "assets/PretendardVariable.woff2"):
        check((viewer / name).is_file(), "missing #444 archive")
    report = Report(Inputs(original, root, candidates, phones, phone_builds))
    with tempfile.TemporaryDirectory(dir=viewer) as scratch:
        stage = Path(scratch) / "comparison"
        export(stage, report)
        save_manifest(stage / "study-plan.json", report.inputs.candidates)
        shutil.copyfile(
            CODE.parents[1] / "docs/results/heads-448-development.md",
            stage / "development.md",
        )
        shutil.copyfile(
            CODE.parents[1] / "docs/results/heads-448-appendix.md",
            stage / "registration-research.md",
        )
        for extension in ("html", "css", "js"):
            name = "comparison." + extension
            shutil.copyfile(
                CODE / name, stage / ("index.html" if extension == "html" else name)
            )
        manifest(stage)
        stage.rename(target)
    for entry in report.entries:
        for panel in entry["panels"]:
            scale = panel["summary"]
            print(
                entry["engine"],
                entry["version"],
                panel["study"],
                scale["after_correct"],
                "/",
                scale["after_total"],
                "matched visits,",
                panel["passed"],
                "/",
                len(panel["matrix"]),
                "cells met target",
            )
    print(target / "index.html")


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("original", type=Path, help="#444 root with inputs/ and out/")
    parser.add_argument("study", type=Path, help="#448 root with unedited evidence")
    parser.add_argument("manifest", type=Path, help="JSON list of frozen candidates")
    parser.add_argument("viewer", type=Path, help="#444 viewer directory")
    parser.add_argument(
        "--phone", action="append", nargs=2, default=[], metavar=("LOGS", "REVISION")
    )
    parser.add_argument(
        "--phone-build",
        action="append",
        nargs=4,
        default=[],
        metavar=("SERIES", "REVISION", "RUNNER", "BUILD"),
    )
    args = parser.parse_args()
    package(
        args.original,
        args.study,
        load_manifest(args.manifest),
        args.viewer,
        args.phone,
        args.phone_build,
    )
