"""Export a new, verified folder of synthetic results. No model or members are loaded."""

import argparse
import hashlib
import os
import shutil
import tempfile
from pathlib import Path

from assets import HERE
from campaign import PLATFORMS, Campaign
from observations import check
from partitions import pixels, static, transfer
from tables import export_trials, save
from timelines import attempts, visits
from verification import comparisons, diagnostics, roc


def galleries(c):
    for engine in PLATFORMS:
        e = c.stills[engine, "extended"]
        for profile in e.cameras:
            for mm in (650, 1000):
                key = f"{profile}-{mm}"
                solo = [
                    label
                    for (src, label), status in e.singles.items()
                    if src == key and status == "registered"
                ]
                pairs = [row for (src, a, b), row in e.pairs.items() if src == key]
                yield {
                    "engine": engine,
                    "camera": profile,
                    "mm": mm,
                    "single": "".join(sorted(solo)),
                    "forward": e.rosters[key],
                    "reverse": e.rosters["reverse-" + key],
                    "largest_example": e.rosters["max-" + key],
                    "pairs": len(pairs),
                    "blocked": sum(item[0] for item in pairs),
                }


def scores(folder, c):
    rows = []
    for engine in PLATFORMS:
        result, measured = diagnostics(comparisons(c.stills[engine, "extended"]))
        rows.append({"engine": engine, **result})
        save(folder, f"roc-{engine}", roc(measured))
    save(folder, "diagnostics", rows)


def archive(folder, c):
    # Only the selected replay records and schedules. No binary input, logs,
    # member data or unrelated files from the working directory.
    raw = folder / "raw"
    raw.mkdir()
    for name, digest in c.digests.items():
        if name.endswith(".tsv"):
            file = c.root / "out" / name
            with file.open("rb") as stream:
                check(
                    hashlib.file_digest(stream, "sha256").hexdigest() == digest,
                    "changed replay",
                )
            shutil.copyfile(file, raw / name)
        else:
            shutil.copyfile(
                c.root / "inputs" / name / "frames.tsv", raw / (name + ".frames.tsv")
            )
    save(
        folder,
        "checksums",
        ({"record": name, "sha256": value} for name, value in c.digests.items()),
    )


def export(base: Path, target: Path):
    if target.exists() or target.is_symlink():
        raise FileExistsError(target)
    target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    campaign = Campaign.read(base)
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        folder = Path(tmp) / "metrics"
        folder.mkdir()
        export_trials(folder, campaign)
        for rows in (static, transfer, pixels, galleries, attempts, visits):
            save(folder, rows.__name__, rows(campaign))
        scores(folder, campaign)
        archive(folder, campaign)
        folder.rename(target)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(
        description="합성 장면과 판정 이력을 재검증하고 새 폴더에 집계표를 만듭니다."
    )
    parser.add_argument("destination", type=Path)
    parser.add_argument("--base", type=Path, default=HERE)
    args = parser.parse_args()
    export(args.base, args.destination)
