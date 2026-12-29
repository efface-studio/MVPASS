"""Read the preserved development record, never included in held-out scores."""

import hashlib
from collections import Counter
from pathlib import Path

from compare_direct import require_same_evidence
from compare_rollup import evidence
from compare_safety import audit_stills, census, safety_status
from compare_scope import source_kind
from observations import check
from tables import save

SERIES = (
    ("Android 4C", "android/dev/c4c", "an", ("scale", "third")),
    (
        "Apple 4B",
        "apple/c4b",
        "ap",
        ("scale", "third", "core", "holdout", "blind", "extended", "stress", "bands"),
    ),
)


def labels(path):
    lines = (
        path.read_text(encoding="utf-8").split("```text\n", 1)[1].split("\n```", 1)[0]
    )
    references = {}
    for line in lines.splitlines():
        value, name = line.split("  ")
        check(name not in references, "duplicate development fingerprint")
        references[name] = value
    return references


def verified(path, root, expected):
    with path.open("rb") as f:
        check(
            hashlib.file_digest(f, "sha256").hexdigest()
            == expected[path.relative_to(root).as_posix()],
            "development record changed",
        )
    return path


def partition(raw):
    original = []
    miss = []
    for (_, visit, _), q in raw.queries.items():
        if q.category not in ("member", "tie"):
            original.append(q)
        outcome = safety_status(q)
        if outcome not in ("correct", "explicit_unknown"):
            miss.append(
                {
                    "camera": q.visit.profile,
                    "visit": visit,
                    "sample_mm": q.visit.mm,
                    "condition": q.visit.condition,
                    "subject": None if q.category == "tie" else q.visit.subject,
                    "source": q.source,
                    "method": source_kind(q.source),
                    "ids": q.ids,
                    "member": None
                    if q.category == "tie"
                    else int(q.category == "member"),
                    "selected": q.winner,
                    "outcome": outcome,
                    "state": q.reason,
                }
            )
    observed = census(original)
    counts, incidents = audit_stills(raw)
    check(
        len(miss) == counts["total"] - counts["correct"] - counts["explicit_unknown"],
        "missing visit",
    )
    check(
        observed["total"] == counts["nonmembers"]
        and observed["blocked"] == counts["false_selection"],
        "nonmember outcome",
    )
    return {
        **counts,
        "outside_missing": observed["incomplete"],
        "outside_pending": observed["total"]
        - observed["explicit_unknown"]
        - observed["blocked"]
        - observed["incomplete"],
        "wrong_visits": len({(x["camera"], x["visit"]) for x in incidents}),
    }, miss


def snapshot(root: Path, folder: Path):
    expected = labels(folder / "development.md")
    rows = []
    cases = []
    for engine, dirname, code, studies in SERIES:
        for study in studies:
            key = {"engine": engine, "study": study}
            direct, current = (
                evidence(
                    verified(
                        root / dirname / f"{code}-{study}{suffix}.tsv", root, expected
                    ),
                    study,
                )
                for suffix in ("-direct", "")
            )
            require_same_evidence(direct, current)
            baseline = census(direct.queries.values())
            result, problems = partition(current)
            rows.append({**key, "direct_unsafe": baseline["blocked"], **result})
            cases.extend({**key, **x} for x in problems)
    save(folder, "interim_summary", rows)
    save(folder, "interim_cases", cases)
    collisions = Counter(
        (r["engine"], r["study"], r["subject"], r["selected"])
        for r in cases
        if r["outcome"] == "false_selection"
    )
    check(
        sum(collisions.values()) == sum(r["false_selection"] for r in rows),
        "incorrect nonmember selections",
    )
    return rows, collisions
