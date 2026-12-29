"""Assemble the offline Korean report, the unedited centre frame and the model turns."""

import argparse
import csv
import hashlib
import json
import shutil
from pathlib import Path

from assets import HERE
from campaign import PLATFORMS, SESSIONS
from mesh import SUBJECTS
from observations import STUDIES, check
from report_cases import results
from turntable import HALF_TURN, STEP, views
from verify import verify

LOCAL = Path(__file__).parent.resolve()
PUBLIC = LOCAL.parents[1] / "web" / "public"


def resources(dest, data, checksums):
    stage = dest / "assets"
    for relative in ("mvpass.svg", "fonts/PretendardVariable.woff2", "fonts/OFL.txt"):
        shutil.copyfile(PUBLIC / relative, stage / Path(relative).name)
    for key in ("hd", "fhd"):
        source = HERE / "inputs" / ("extended-" + key)
        check(verify(source) == checksums[source.name], f"stale images for {key}")
        folder = stage / "inputs" / key
        folder.mkdir(parents=True, exist_ok=True)
        for row in data["ap"]["cases"][key]["rows"]:
            # Export only the exact centre exposure of each synthetic probe.
            target = stage / "inputs" / row["input"]
            check(target.parent == folder and target.stem.isnumeric(), "unknown frame")
            original = source / (target.stem + "_0001.jpg")
            if not target.is_file() or target.read_bytes() != original.read_bytes():
                shutil.copyfile(original, target)


def assemble(dest, update_assets=True):
    metrics = dest / "metrics"
    for name in (
        "report.md",
        "observations.csv",
        "queries.csv",
        "enrollments.csv",
        "scans.csv",
        "diagnostics.csv",
    ):
        check((metrics / name).is_file(), f"missing {name} under metrics")
    # Read only expected records from the same archive as the downloadable CSVs.
    with (metrics / "checksums.csv").open(encoding="utf-8-sig", newline="") as stream:
        checksums = {row["record"]: row["sha256"] for row in csv.DictReader(stream)}
    names = {f"{p}-{s}" for p in PLATFORMS for s in STUDIES if s != "smoke"}
    for name in names | SESSIONS.keys():
        path = metrics / "raw" / (name + ".tsv")
        with path.open("rb") as raw:
            check(
                hashlib.file_digest(raw, "sha256").hexdigest() == checksums[path.name],
                f"stale {name}",
            )
    data = results(metrics / "raw")
    data["turn"] = {"end": HALF_TURN, "step": STEP}
    stage = dest / "assets"
    for label in SUBJECTS:
        check((dest / "models" / f"{label}.glb").is_file(), "run glb.py first")
        for name, _ in views():
            check(
                (stage / "turn" / label / f"{name}.webp").is_file(),
                "run turntable.py first",
            )
    if update_assets:
        resources(dest, data, checksums)
    for engine in ("ap", "an"):
        for group in data[engine]["cases"].values():
            for row in group["rows"]:
                check((stage / "inputs" / row["input"]).is_file(), "missing input")
    script = json.dumps(
        data, ensure_ascii=False, allow_nan=False, separators=(",", ":")
    )
    (stage / "cases.js").write_text(
        "const reportData = " + script + ";\n", encoding="utf-8"
    )
    for filename in ("viewer.css", "viewer.js", "results.js"):
        shutil.copyfile(LOCAL / filename, stage / filename)
    write_page(dest)


def write_page(dest):
    page = (LOCAL / "viewer.html").read_text(encoding="utf-8")
    if (dest / "comparison/index.html").is_file():
        page = page.replace(
            "<!-- camera-comparison-link -->",
            '<p class="fine"><a href="comparison/index.html"><strong>카메라별 변경 전후와 독립 검증 보기 →</strong></a></p>',
        )
    (dest / "index.html").write_text(page, encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=HERE / "deliver")
    parser.add_argument("--layout-only", action="store_true")
    args = parser.parse_args()
    assemble(args.output, not args.layout_only)
