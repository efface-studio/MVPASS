"""Verify physical-device inference on synthetic inputs without copying device data."""

import hashlib
import json
import re
from dataclasses import dataclass
from pathlib import Path

from camera import CAMERAS
from observations import check

ENGINE = "iphone-replay"


@dataclass(frozen=True)
class PhoneReplay:
    folder: Path
    commit: str
    version: str
    platform: str = ENGINE
    studies: tuple[str, ...] = ("core",)
    sessions: tuple[str, ...] = ()
    motion_commit: None = None

    @property
    def key(self):
        return {"engine": ENGINE, "version": self.version}


def validate_run(info, digests):
    names = {f"core-{sensor}" for sensor in CAMERAS}
    check(
        info["source"] == "synthetic-replay"
        and type(info["candidate_first"]) is bool
        and len(info["dataset"]) == len(names)
        and set(info["dataset"]) == names,
        "unexpected device recording",
    )
    check(info["inputs"] == {k: digests[k] for k in names}, "device JPEG fingerprints")
    check(info["frames_per_pass"] == 400 * len(names), "device frame count")
    return "candidate-first" if info["candidate_first"] else "baseline-first"


def device_run(folder, revision, digests):
    check(re.fullmatch(r"[0-9a-f]{7,40}", revision), "device candidate revision")
    # Never forward the raw metadata, device name, OS, serial or local paths.
    info = json.loads((folder / "run.json").read_bytes())
    version = validate_run(info, digests)
    return PhoneReplay(folder, revision, version)


def add_device(report, run):
    recorded = json.loads((run.folder / "report.json").read_bytes())
    snapshots = []
    baseline = run.version + "-original"
    for side, version in (("before", baseline), ("after", run.version)):
        path = run.folder / (side + ".tsv")
        with path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        report.inputs.digests[f"{ENGINE}/{run.version}/{side}.tsv"] = digest
        key = {"engine": ENGINE, "version": version}
        snapshots.append(report.static(key, path, "core"))
        result = report.rows["security"][-1]
        check(
            {k: v for k, v in result.items() if k not in ("engine", "version", "study")}
            == recorded[side]["all_galleries"],
            "device safety totals",
        )
    block = report.paired(run, "core", *snapshots)
    check(block["matrix"] == recorded["fixed_gallery"], "device matrix")
    report.entries.append(
        {
            **run.key,
            "baseline": baseline,
            "commit": run.commit,
            "motionCommit": None,
            "panels": [block],
        }
    )
