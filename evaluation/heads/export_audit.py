"""Additional comparisons from archived synthetic evidence, never live inputs."""

import argparse
import csv
import hashlib
import os
import tempfile
from pathlib import Path

from arrangements import collision_rows, order_rows
from associations import roster_rows, switches
from campaign import PLATFORMS, SESSIONS
from distributions import by_subject, distribution_rows
from evidence import Evidence
from geometry_controls import controls
from observations import check, unique
from prompt_coverage import prompt_rows, ranges
from registries import validate_orders
from tables import save
from traces import trace


def verified_logs(folder):
    """Only explicitly named synthetic records. Never use a path from the manifest."""
    digests = {}
    with (folder / "checksums.csv").open(encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream, strict=True):
            unique(digests, row["record"], row["sha256"])
    names = [engine + "-extended" for engine in PLATFORMS] + [
        run for run, (_, mode) in SESSIONS.items() if mode == "rgb"
    ]
    files = {}
    for name in names:
        path = folder / "raw" / (name + ".tsv")
        check(path.is_file() and not path.is_symlink(), "required log missing")
        with path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        check(digests.get(path.name) == digest, "changed replay: " + name)
        files[name] = path
    return files


def export(folder, target):
    if target.is_symlink() or target.exists():
        raise FileExistsError(target)
    files = verified_logs(folder)
    snapshots = {
        engine: Evidence(files[engine + "-extended"], "extended")
        for engine in PLATFORMS
    }
    for e in snapshots.values():
        validate_orders(e)
    sequences = {
        run: trace(files[run], study, mode)[0]
        for run, (study, mode) in SESSIONS.items()
        if mode == "rgb"
    }
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with tempfile.TemporaryDirectory(dir=target.parent) as work:
        dest = Path(work) / "audit"
        dest.mkdir()
        for title, rows in (
            ("orders", order_rows),
            ("conflicts", collision_rows),
            ("rosters", roster_rows),
            ("switches", switches),
            ("distributions", distribution_rows),
            ("pair_scores", by_subject),
        ):
            save(dest, title, rows(snapshots))
        save(dest, "prompts", prompt_rows(sequences))
        save(dest, "trajectories", ranges(sequences))
        save(dest, "geometry", controls())
        dest.rename(target)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(
        description="보관된 합성 판독 자료로 명단·유사도·영상 입력을 비교합니다."
    )
    parser.add_argument("metrics", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    export(args.metrics, args.destination)
