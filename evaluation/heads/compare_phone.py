"""Verify physical-device inference on synthetic inputs without copying device data."""

import hashlib
import json
import re
from dataclasses import dataclass
from pathlib import Path

from metrics import summary

from camera import CAMERAS
from compare_order import certificate, input_hash
from compare_safety import safety_status
from evidence import Evidence
from observations import check, unique

ENGINE = "iphone-replay"


@dataclass(frozen=True)
class PhoneReplay:
    folder: Path
    commit: str
    order: str
    build: str
    series: str = ""
    runner: str | None = None
    input_sequence: tuple[str, ...] = ()
    platform: str = ENGINE
    studies: tuple[str, ...] = ("core",)
    sessions: tuple[str, ...] = ()
    motion_commit: None = None

    @property
    def version(self):
        return f"{self.series}-{self.order}" if self.series else self.order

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
    check(info.get("study", "core") == "core", "unexpected device study")
    if "input_sequence" in info:
        order = info["input_sequence"]
        check(
            isinstance(order, list)
            and len(order) == len(names)
            and set(order) == names,
            "bad input sequence",
        )
    check(info["frames_per_pass"] == 400 * len(names), "device frame count")
    return "candidate-first" if info["candidate_first"] else "baseline-first"


def device_run(folder, revision, digests, *, series="", runner=None, build=None):
    check(re.fullmatch(r"[0-9a-f]{7,40}", revision), "device candidate revision")
    # Never forward the raw metadata, device name, OS, serial or local paths.
    info = json.loads((folder / "run.json").read_bytes())
    order = validate_run(info, digests)
    check(re.fullmatch(r"[0-9a-f]{64}", info["build"]), "missing embedded build hash")
    check(build is None or build == info["build"], "different embedded build")
    return PhoneReplay(
        folder,
        revision,
        order,
        info["build"],
        series,
        runner,
        tuple(info.get("input_sequence", ())),
    )


def device_runs(phones, digests, products=()):
    """Every revision has a distinct label and its own before/after sequence."""
    locks = {}
    for label, revision, runner, build in products:
        check(
            re.fullmatch(r"[A-Z][1-9][0-9]?[a-z]?", label)
            and re.fullmatch(r"[0-9a-f]{40}", revision)
            and re.fullmatch(r"[0-9a-f]{40}", runner)
            and re.fullmatch(r"[0-9a-f]{64}", build),
            "invalid phone series",
        )
        unique(locks, revision, {"series": label, "runner": runner, "build": build})
    check(
        len({p["series"] for p in locks.values()})
        == len({p["build"] for p in locks.values()})
        == len(locks),
        "duplicate phone label or build",
    )
    revisions = {commit for _, commit in phones}
    check(
        (not locks and len(revisions) <= 1) or revisions == set(locks),
        "missing phone revision",
    )
    runs = [
        device_run(Path(folder), commit, digests, **locks.get(commit, {}))
        for folder, commit in phones
    ]
    check(len({p.version for p in runs}) == len(runs), "duplicate phone replay order")
    check(len({p.build for p in runs}) == len(revisions), "changed phone build")
    return runs


def timing(trials):
    """One duration per visit, summing three frame-processing times."""
    grouped = {label: [] for label in CAMERAS}
    for (camera, _), trial in trials.items():
        check(len(trial.frames) == 3, "phone triplet incomplete")
        grouped[camera].append(sum(frame.ms for frame in trial.frames))
    check(
        all(len(values) == 120 for values in grouped.values()),
        "phone camera denominator",
    )
    grouped["all"] = [ms for group in grouped.values() for ms in group]
    for label, values in grouped.items():
        stats = summary(values)
        yield {
            "camera": label,
            "visits": stats["n"],
            "mean_ms": stats["mean"],
            "p95_ms": stats["p95"],
        }


def device_proof(run, raw, digests):
    observed = tuple(dict.fromkeys(ds for ds, _ in raw.frames))
    order = run.input_sequence or observed
    check(observed == order, "frames disagree with phone sequence")
    cameras = tuple(study.removeprefix("core-") for study in order)
    proof = certificate(
        raw, digests, False, input_hash("core", digests, cameras), initial=cameras
    )
    del proof["repeat"]
    return {
        "series": run.series,
        "judge": run.commit,
        "runner": run.runner,
        "build": run.build,
        "pass_order": run.order,
        "order_source": "declared" if run.input_sequence else "observed",
        **proof,
    }


def scored_digest(path, total):
    """Include the exact serialized Q scores as well as the selected identity."""
    with path.open("rb") as stream:
        decisions = sorted(row for row in stream if row.startswith(b"Q\t"))
    check(len(decisions) == total, "missing scored decision")
    return hashlib.sha256(b"".join(decisions)).hexdigest()


def exceptions(raw):
    """One visit can be withheld against multiple reference rosters."""
    for (dataset, visit, source), q in raw.queries.items():
        verdict = safety_status(q)
        if verdict in ("correct", "explicit_unknown"):
            continue
        yield {
            "visit": dataset + "/" + visit,
            "camera": q.visit.profile,
            "mm": q.visit.mm,
            "condition": q.visit.condition,
            "subject": q.visit.subject,
            "source": source,
            "roster": q.ids,
            "outcome": verdict,
            "selected": q.winner,
        }


def add_device(report, run):
    recorded = json.loads((run.folder / "report.json").read_bytes())
    check(
        recorded["run"] == json.loads((run.folder / "run.json").read_bytes()),
        "inconsistent phone recording",
    )
    snapshots = []
    previous = None
    baseline = run.version + "-original"
    for side, version in (("before", baseline), ("after", run.version)):
        path = run.folder / (side + ".tsv")
        with path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        check(
            not any(
                digest == v
                for k, v in report.inputs.digests.items()
                if k.startswith(ENGINE + "/")
            ),
            "duplicate phone pass",
        )
        report.inputs.digests[f"{ENGINE}/{run.version}/{side}.tsv"] = digest
        key = {"engine": ENGINE, "version": version}
        raw = Evidence(path, "core", tuple(CAMERAS))
        proof = device_proof(run, raw, report.inputs.digests)
        proof["scored_sha256"] = scored_digest(path, len(raw.queries))
        if snapshots:
            check(
                proof["frame_order_sha256"] == previous,
                "phone before/after order differs",
            )
        previous = proof["frame_order_sha256"]
        snapshots.append(report.static(key, path, "core", raw=raw))
        scope = {**run.key, "side": side}
        report.append("phone_order", scope, [proof])
        report.append("phone_timing", scope, timing(snapshots[-1].comparisons))
        result = report.rows["security"][-1]
        if side == "after":
            missing = list(exceptions(raw))
            check(
                len(missing)
                == result["total"] - result["correct"] - result["explicit_unknown"],
                "unexpected device exception count",
            )
            report.append("phone_exceptions", scope, missing)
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
            "series": run.series,
            "order": run.order,
            "motionCommit": None,
            "panels": [block],
        }
    )
