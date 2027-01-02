"""Verify controlled exposures, both decision logs, and every gallery after replay."""

import argparse
import hashlib
import os
from collections import defaultdict
from pathlib import Path

from compare_direct import require_same_evidence
from compare_order import INPUTS, certificate, confirm_input, input_hash
from compare_rosters import fresh
from evidence import Evidence
from eyewear_input import ARMS, TRIALS
from eyewear_stats import paired_rows, target
from observations import check, schedule
from registries import validate_orders
from tables import save
from verify import verify

# Input-only JPEG and schedule fingerprints, never decisions or labels.
CONTROLS = {
    "fourth-bare": "05dfa80cfa7c7c3bfbcffa1bada423e444ba44fa1ca96e0615312d2602df3b22",
    "fourth-front": "661a352fe4c90caecdfde8f82c28c9faf98ca4ce7cdf29b6af16cf4c37031711",
    "fourth-front-bare": "8ba8b531776ade35322b0e64f70a85c6948399bb1c15c01b4f5908e62c256dec",
    "fifth-bare": "c2ba3f3243b6a60b45000aca9bb9e48955825ddc3081175b75d306f19c589e0a",
    "fifth-front": "47f18ddf10f81f4386d508c3a67827e47ac19805c836abe22d6d5455cc2ce529",
    "fifth-front-bare": "74e0ac3503f72e2e87e5aa63421c2d94d5f51cd723aff3ac1e7b43765fd330b3",
}


def packet(path, study):
    return {f"{study}-{p}": verify(path / f"{study}-{p}") for p in INPUTS}


def variant(source, run, study):
    inputs = run / "input"
    digests = packet(inputs, study)
    recorded = (run / "generation.log").read_text().splitlines()
    changed = defaultdict(int)
    for (folder, visit), sample in schedule(study, INPUTS).items():
        for index in range(len(sample.frames)):
            name = Path(folder) / f"{visit}_{index:04}.jpg"
            differs = (source / name).read_bytes() != (inputs / name).read_bytes()
            check(differs == target(sample), f"unexpected substitution: {name}")
            changed[folder] += differs
    check(
        recorded
        == [f"{key} {changed[key]} {value}" for key, value in digests.items()]
        + [input_hash(study, digests, INPUTS)],
        "generation receipt differs",
    )
    return digests


def read_pair(directory, platform, study, arm, digests, tables, previous=None):
    pair = {}
    for kind, suffix in (("candidate", ""), ("direct", "-direct")):
        path = directory / f"{platform}-{study}{suffix}.tsv"
        evidence = Evidence(path, study, INPUTS)
        validate_orders(evidence)
        pair[kind] = evidence
        context = {"platform": platform, "study": study, "arm": arm, "rule": kind}
        proof = certificate(
            evidence, digests, False, input_hash(study, digests, INPUTS)
        )
        with path.open("rb") as log:
            tables["proof"].append(
                {
                    **context,
                    **proof,
                    "log_sha256": hashlib.file_digest(log, "sha256").hexdigest(),
                }
            )
        baseline = previous[kind] if previous is not None else evidence
        for row in paired_rows(baseline, evidence):
            tables["comparisons"].append({**context, **row})
        for row in fresh(evidence).cells:
            # The original protocol uses private within-study slots. Only the
            # cohort and camera are needed in this cross-study table.
            row.pop("roster")
            tables["primary"].append({**context, **row})
    require_same_evidence(pair["direct"], pair["candidate"])
    return pair


def review(root, work, output, *, android=False):
    tables = defaultdict(list)
    for study in TRIALS:
        source = root / study
        original = packet(source, study)
        confirm_input(study, original)
        if android:
            read_pair(root / "android/v4", "an", study, "source", original, tables)
        base = read_pair(root / "apple/v4", "ap", study, "source", original, tables)
        arms = {}
        for arm in ARMS:
            run = work / f"{study}-{arm}"
            inputs = variant(source, run, study)
            signature = input_hash(study, inputs, INPUTS)
            check(signature == CONTROLS[run.name], "wrong optical condition")
            pair = read_pair(run / "results", "ap", study, arm, inputs, tables, base)
            arms[arm] = pair["candidate"]
        # Complete the other two sides of the factorial comparison without
        # pooling different people or using the first match as the outcome.
        for before in ("bare", "front"):
            for row in paired_rows(arms[before], arms["front-bare"]):
                tables["cross"].append(
                    {"study": study, "before": before, "after": "front-bare", **row}
                )
    output.mkdir(mode=0o700)
    for name, rows in tables.items():
        save(output, name, rows)
    unsafe = sum(
        r["blocked"]
        for r in tables["comparisons"]
        if r["scope"] == "all" and r["rule"] == "candidate"
    )
    check(unsafe == 0, f"{unsafe} wrong selections, see tables")


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("work", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--android", action="store_true", help="include archived source trials only"
    )
    options = parser.parse_args()
    review(options.root, options.work, options.output, android=options.android)
