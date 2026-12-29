"""Check a separate Apple multi-user enrollment diagnostic before publication."""

import csv
import hashlib
from collections import Counter, defaultdict
from itertools import product
from pathlib import Path

from motion import ATTEMPTS, VISITORS
from observations import check, number, unique

ARMS = ("front", "base", "pool")
METHODS = ("review", "region", "direct")
DISTANCES = (650, 1000, 1500, 2000)
VISITS = 4
ORDERS = ("ascending", "descending")
SIZE = len(ATTEMPTS)
STATUSES = (
    "correct",
    "wrong",
    "missed",
    "rejected",
    "ambiguous",
    "changed",
    "incomplete",
    "unfinished",
    "inconsistent",
    "presentation",
)
NOT_CONFIRMED = ("several-majorities", "unconfirmed-peak", "raw-margin")
COLUMNS = {
    "orders": "source,members,count,weak,strong,ambiguous,incomplete,control",
    "duplicates": "source,members,cohort,total," + ",".join(STATUSES),
    "scans": "source,members,method,cohort,total," + ",".join(STATUSES),
    "causes": "source,cohort,direct_cause,region,review,pooled,single,total,minimum_peak_gap,minimum_majority_gap,peak_gap_above_0.05",
}


def read(folder: Path, schema=COLUMNS):
    tables = {}
    signatures = {}
    for name, fields in schema.items():
        path = folder / f"{name}.csv"
        with path.open("rb") as f:
            signatures[path.name] = hashlib.file_digest(f, "sha256").hexdigest()
        with path.open("r", encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f)
            check(
                reader.fieldnames == fields.split(","), "unexpected diagnostic schema"
            )
            rows = list(reader)
        check(
            rows and all(None not in row and None not in row.values() for row in rows),
            "incomplete diagnostic",
        )
        tables[name] = rows
    return tables, signatures


def non_negative(row, keys):
    counts = {}
    for key in keys:
        raw = row[key]
        check(raw.isascii() and raw.isdigit(), "invalid count")
        counts[key] = int(raw)
    return counts


def orders(rows):
    found = {}
    expected = {
        f"{arm}-{order}-{mm}" for arm, order, mm in product(ARMS, ORDERS, DISTANCES)
    }
    for row in rows:
        src = row["source"]
        check(src in expected, "unknown gallery")
        arm, order, _ = src.split("-")
        ids = row["members"]
        actual = ATTEMPTS if order == "ascending" else ATTEMPTS[::-1]
        check(
            ids == "".join(label for label in actual if label in ids),
            "invalid order or duplicate",
        )
        data = non_negative(
            row, ("weak", "strong", "ambiguous", "incomplete", "control")
        )
        check(sum(data.values()) == SIZE, "lost enrollment")
        check(
            data["weak"] + data["control"] == int(row["count"]) == len(ids),
            "inconsistent gallery",
        )
        check(
            (not data["weak"] if arm == "pool" else not data["control"]),
            "mixed controls",
        )
        unique(found, src, ids)
    check(found.keys() == expected, "missing gallery")
    return found


def expected_counts(size, duplicate):
    if duplicate:
        return {
            "same-clip": size,
            "other-distance": size * (len(DISTANCES) - 1),
            "not-in-gallery": len(DISTANCES) * (SIZE - size),
        }
    return {
        "member": size * VISITS,
        "external": (len(VISITORS) - SIZE) * VISITS,
        "held": (SIZE - size) * VISITS,
    }


def outcomes(rows, groups, *, duplicate=False):
    results = {}
    expected = {
        (src, method, cohort): n
        for src, ids in groups.items()
        for method in (("control",) if duplicate else METHODS)
        for cohort, n in expected_counts(len(ids), duplicate).items()
        if n
    }
    for row in rows:
        src, method, cohort = row["source"], row.get("method", "control"), row["cohort"]
        key = src, method, cohort
        check(
            key in expected and row["members"] == groups[src],
            "contradictory gallery record",
        )
        counts = Counter(non_negative(row, STATUSES))
        check(
            sum(counts.values()) == int(row["total"]) == expected[key],
            "missing gallery visit",
        )
        member = cohort in {"member", "same-clip", "other-distance"}
        check(
            (
                counts["rejected"] == 0
                if member
                else counts["correct"] == counts["missed"] == 0
            ),
            "wrong cohort",
        )
        unique(results, key, counts)
    check(results.keys() == expected.keys(), "missing cohort")
    return results


def reason(reason):
    if reason in NOT_CONFIRMED:
        return "ambiguous"
    check(
        reason
        in {
            "match",
            "unknown",
            "changed",
            "ambiguous",
            "incomplete",
            "unfinished",
            "inconsistent",
            "presentation",
        },
        "invalid decision",
    )
    return reason


def causes(rows, scans, groups):
    traces = defaultdict(Counter)
    reported = defaultdict(Counter)
    for row in rows:
        src, cohort = row["source"], row["cohort"]
        check((src, "review", cohort) in scans, "unplanned explanation")
        raw = row["direct_cause"]
        values = non_negative(row, ("pooled", "single", "total", "peak_gap_above_0.05"))
        total = values["total"]
        check(
            0 < total
            and 0 <= values["single"] <= values["pooled"] <= len(groups[src])
            and values["peak_gap_above_0.05"] <= total,
            "bad support",
        )
        for name in ("minimum_peak_gap", "minimum_majority_gap"):
            if row[name]:
                number(row[name], -2, 2)
        if row["review"] == "match":
            check(raw == row["region"] == "match", "joint decision lacks support")
        for method, verdict in [
            ("direct", raw),
            ("region", row["region"]),
            ("review", row["review"]),
        ]:
            traces[src, method, cohort][reason(verdict)] += total
        reported[src.split("-")[0], cohort][raw] += total
    check(traces.keys() == scans.keys(), "missing explanation")
    for key, stats in scans.items():
        counts = stats.copy()
        counts["match"] = counts.pop("correct") + counts.pop("wrong")
        counts["unknown"] = counts.pop("missed") + counts.pop("rejected")
        check(counts == traces[key], "explanations disagree with visits")
    return reported


def validate(tables):
    groups = orders(tables["orders"])
    duplicates = outcomes(tables["duplicates"], groups, duplicate=True)
    scans = outcomes(tables["scans"], groups)
    breakdown = causes(tables["causes"], scans, groups)
    return groups, duplicates, scans, breakdown
