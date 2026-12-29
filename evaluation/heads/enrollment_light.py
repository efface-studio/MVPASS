"""A separate enrollment-only test, using first sweeps and synthetic depth."""

from collections import Counter, defaultdict
from itertools import product
from math import ceil

from fusion.admission_trace import DISTANCES, OUTCOMES, plan
from gallery_review import SIZE, non_negative, read
from observations import check, number, unique

RATES = {"laps-fhd": 15, "far-fhd": 15, "rate-fhd": 30}
CONTINUED = {"far-laps-fhd": 15, "rate-laps-fhd": 30}
LIGHTS = ("original", "dim", "bright", "sidelight", "backlit")
CONTROL = ("plane", "absent", "rgb")
SCENES = tuple(f"light-{x}" for x in LIGHTS) + tuple(f"negative-{x}" for x in CONTROL)
POSITIONS = ("front", "left", "right", "up", "down")
OUT = tuple(x.replace("-", "_") for x in OUTCOMES) + ("other",)
COUNTS = ("attempts", *OUT, "progress_drop_attempts", "progress_zero_attempts")
KEY = "dataset,mode,scenario,"
METRICS = ",".join(COUNTS) + ",median_ms,p95_ms"
COLUMNS = {
    "summary": KEY + METRICS,
    "distances": KEY + "mm," + METRICS,
    "unfinished": KEY + "mm,visit," + ",".join(POSITIONS) + ",hint",
}


def selected(rows, rates):
    for row in rows:
        if row["mode"] == "C4c" and row["scenario"].startswith(("light-", "negative-")):
            dataset, scenario = row["dataset"], row["scenario"]
            check(dataset in rates and scenario in SCENES, "unknown enrollment input")
            yield (dataset, scenario), row


def unfinished(rows, rates):
    visits = {}
    for (dataset, scenario), row in selected(rows, rates):
        mm = int(row["mm"])
        key = (dataset, scenario, mm)
        subject = plan(dataset).get(row["visit"])
        check(subject and subject[0] == mm, "wrong enrollment distance")
        counts = non_negative(row, POSITIONS)
        check(max(counts.values()) <= 3 and min(counts.values()) < 3, "invalid samples")
        missing = [name for name, value in counts.items() if value < 3]
        unique(
            visits,
            (*key, row["visit"]),
            {
                "dataset": dataset,
                "scenario": scenario,
                "mm": mm,
                "subject": subject[1],
                "visit": row["visit"],
                **counts,
                "lacking": missing[0] if len(missing) == 1 else "multiple",
            },
        )
    return visits


def elapsed(row, completed, end_ms):
    if not completed:
        check(row["median_ms"] == row["p95_ms"] == "", "time without completion")
        return None, None
    # Each group contains up to eight attempts. Its nearest-rank P95 is the maximum.
    check(ceil(completed * 0.95) == completed, "time group too large")
    last = number(row["p95_ms"], 1, end_ms)
    return number(row["median_ms"], 1, last), last


def validate(tables, *, continued=False):
    rates = CONTINUED if continued else RATES
    gaps = unfinished(tables["unfinished"], rates)
    n_gaps = Counter(k[:3] for k in gaps)
    grouped = defaultdict(Counter)
    rows = {}
    for pair, row in selected(tables["distances"], rates):
        dataset, scenario = pair
        mm = int(row["mm"])
        key = (*pair, mm)
        counts = non_negative(row, COUNTS)
        check(
            counts["attempts"] == SIZE == sum(counts[k] for k in OUT),
            "enrollment total",
        )
        check(
            counts["progress_zero_attempts"]
            <= counts["progress_drop_attempts"]
            <= SIZE,
            "reset count",
        )
        check(counts["unfinished"] == n_gaps[key], "unfinished count")
        median, last = elapsed(row, counts["registered"], 10200 if continued else 5400)
        grouped[pair].update(counts)
        unique(
            rows,
            key,
            {
                "dataset": dataset,
                "hz": rates[dataset],
                "scenario": scenario,
                "mm": mm,
                **counts,
                "median_ms": median,
                "p95_ms": last,
                "control": int(scenario.startswith("negative-")),
                "meets_95": int(counts["registered"] * 100 >= 95 * SIZE)
                if scenario.startswith("light-")
                else None,
            },
        )
    expected = set(product(rates, SCENES))
    totals = {}
    for pair, row in selected(tables["summary"], rates):
        unique(totals, pair, non_negative(row, COUNTS))
    check(set(totals) == expected and grouped == totals, "summary mismatch")
    check(
        set(rows) == {(d, s, m) for d, s in expected for m in DISTANCES[d]},
        "incomplete coverage",
    )
    return list(rows.values()), list(gaps.values())


def record(report, candidate):
    tables, digests = read(candidate.folder(report.inputs.root) / "admission", COLUMNS)
    for name, value in digests.items():
        report.inputs.digests[
            f"{candidate.platform}/{candidate.version}/admission/{name}"
        ] = value
    conditions, omitted = validate(tables)
    key = {**candidate.key, "supplement": candidate.enrollment_commit}
    report.append("enrollment_light", key, conditions)
    report.append("enrollment_unfinished", key, omitted)
