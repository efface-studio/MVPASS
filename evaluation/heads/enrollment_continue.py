"""Measure a second sweep on the same 1.5 m and 2 m enrollment sessions."""

import hashlib
from statistics import median

from enrollment_light import COLUMNS, CONTROL, LIGHTS, OUT, POSITIONS, validate
from enrollment_sequence import INDEX, signatures
from fusion.admission_trace import load, plan
from gallery_review import read
from observations import check, unique

TABLES = {**COLUMNS, "checksums": INDEX}
CLIPS = ("30hz-5.4s", "15hz-10.2s", "30hz-10.2s")


def verify_file(path, digest):
    with path.open("rb") as f:
        check(
            hashlib.file_digest(f, "sha256").hexdigest() == digest, "unexpected trace"
        )


def input_pairs(original, extension, path):
    # The 15 Hz prefix is the original file. The 30 Hz prefix was rendered
    # separately from the same trajectories. Keep both denominators distinct.
    original_ids = (
        "far-fhd",
        "far-fhd/clips.tsv",
        "far-fhd/frames.tsv",
        "runner/adm4cand",
    )
    check(
        all(extension[k] == original[k] for k in original_ids),
        "capture or runner changed",
    )
    verify_file(path, extension["trace/proof.tsv"])
    header, *rows = path.read_text(encoding="ascii").splitlines()
    check(
        header.split("\t")
        == ["input", original["far-fhd"], original["runner/adm4cand"]],
        "wrong motion source",
    )
    records = {}
    for row in rows:
        key, mm, subject, *hashes = row.split("\t")
        check(
            hashes == [extension[f"generated/{name}/{key}"] for name in CLIPS],
            "clip mismatch",
        )
        check(len(set(hashes)) == len(CLIPS), "duplicate capture format")
        unique(records, key, (int(mm), subject))
    check(records == plan("far-fhd"), "unexpected continuation cohort")


def validate_traces(path, data, continued):
    cells, omitted = validate(data, continued=continued)
    checks = signatures(data["checksums"])
    observed = {}
    folders = {
        15: ("half", "half") if continued else ("far", "."),
        30: ("rate", "rate"),
    }
    for hz, (channel, folder) in folders.items():
        for scene in LIGHTS + CONTROL:
            name = f"{scene}.tsv"
            raw = path / folder / name
            verify_file(raw, checks[f"trace/{channel}/{name}"])
            attempts, pairs = load(raw)
            check(not pairs, "expected individual visits")
            for item in attempts:
                expected = ("negative-" if scene in CONTROL else "light-") + scene
                check(item.scenario == expected, "mismatched lighting condition")
                mm, _ = plan(item.dataset)[item.key]
                key = (hz, item.scenario, mm, item.key)
                unique(observed, key, item)

    gaps = {
        (row["dataset"], row["scenario"], row["visit"]): tuple(
            row[k] for k in POSITIONS
        )
        for row in omitted
    }
    subjects = {}
    for row in cells:
        if row["mm"] < 1500:
            continue
        events = []
        dimensions = row["hz"], row["scenario"], row["mm"]
        for visit, (mm, label) in plan(row["dataset"]).items():
            if mm != row["mm"]:
                continue
            key = (*dimensions, visit)
            check(key in observed, "missing trace entry")
            entry = observed[key]
            check(
                entry.dataset == row["dataset"] and entry.before == "",
                "initial gallery",
            )
            missing = gaps.get((entry.dataset, entry.scenario, visit))
            check(
                missing == (entry.samples if entry.state == "unfinished" else None),
                "inconsistent unfinished visit",
            )
            if entry.state == "registered":
                check(
                    entry.after == label and entry.samples == (3,) * 5,
                    "incomplete or wrong enrollment",
                )
            unique(subjects, key, entry)
            events.append(entry)
        check(len(events) == row["attempts"], "wrong capture count")
        for outcome in OUT:
            check(
                sum(int(e.state.replace("-", "_") == outcome) for e in events)
                == row[outcome],
                "capture result changed",
            )
        check(
            row["progress_drop_attempts"] == sum(e.drops > 0 for e in events)
            and row["progress_zero_attempts"] == sum(e.clears > 0 for e in events),
            "progress mismatch",
        )
        durations = [x.elapsed for x in events if x.state == "registered"]
        if durations:
            check(
                row["p95_ms"] == max(durations)
                and row["median_ms"] == median(durations),
                "duration mismatch",
            )
    check(observed == subjects, "untracked visit")
    return observed


def paired(first, extended):
    check(first.keys() == extended.keys(), "inconsistent continuation")
    rows = []
    for key in sorted(first):
        hz, scene, mm, visit = key
        a, b = first[key], extended[key]
        control = int(scene.startswith("negative-"))
        # A fresh RGB action prompt is randomized. It is an extra negative
        # attempt and must not be compared as a retry of the previous prompt.
        if scene != "negative-rgb":
            if a.state == "unfinished":
                check(
                    a.elapsed == 5400 and 5400 < b.elapsed <= 10200,
                    "wrong session boundary",
                )
            else:
                check(
                    (a.state, a.elapsed, a.after, a.samples, a.drops, a.clears)
                    == (b.state, b.elapsed, b.after, b.samples, b.drops, b.clears),
                    "completed visit changed",
                )
        done = b.state == "registered"
        rows.append(
            {
                "hz": hz,
                "scenario": scene,
                "mm": mm,
                "visit": visit,
                "control": control,
                "first": a.state,
                "continued": b.state,
                "first_ms": a.elapsed,
                "end_ms": b.elapsed,
                "within_5s": int(done and b.elapsed <= 5000),
                "first_sweep": int(a.state == "registered"),
                "added": int(done and b.elapsed > 5400 and not control),
                "registered": int(done),
                "unfinished": int(b.state == "unfinished"),
                "dropped": int(b.drops > 0),
                "reset": int(b.clears > 0),
                "unsafe": int(control and done),
                "lacking": ",".join(
                    name
                    for name, count in zip(POSITIONS, b.samples, strict=True)
                    if b.state == "unfinished" and count < 3
                ),
            }
        )
    return rows


def record(report, candidate):
    folder = candidate.folder(report.inputs.root) / "admission"
    raw = report.inputs.root / "apple" / "range" / "c4c"
    first, old = read(folder, TABLES)
    second, new = read(folder / "continued", TABLES)
    input_pairs(
        signatures(first["checksums"]),
        signatures(second["checksums"]),
        raw / "twolaps" / "proof.tsv",
    )
    results = paired(
        validate_traces(raw, first, False),
        validate_traces(raw / "twolaps", second, True),
    )
    prefix = f"{candidate.platform}/{candidate.version}/admission/"
    for name, digest in {
        **old,
        **{"continued/" + k: v for k, v in new.items()},
    }.items():
        check(
            report.inputs.digests.get(prefix + name, digest) == digest,
            "registration input changed",
        )
        report.inputs.digests[prefix + name] = digest
    key = {**candidate.key, "revision": candidate.continuation_commit}
    report.append("registration_continuation", key, results)
    report.append("continuation_source", key, second["checksums"])
