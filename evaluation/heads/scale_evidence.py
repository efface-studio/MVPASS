"""Verify the 15-person diagnostic independently of the normal gallery format."""

from itertools import combinations

from decision import read_query
from observations import check, lines, number, read_frame, schedule, unique
from registries import greedy
from scale import CANDIDATES, METHODS, SENSORS, SIZES


def order(method, size):
    check(method in METHODS and size in SIZES, "invalid gallery request")
    sequence = CANDIDATES[::-1] if method in ("rev", "back") else CANDIDATES
    return sequence[:size]


def expected(method, attempted, eligible, conflicts):
    check(attempted == order(method, len(attempted)), "registration order changed")
    available = "".join(k for k in attempted if k in eligible)
    if method in ("pool", "back"):
        # Diagnostic only. Never register these individuals together.
        return available or "-"
    return greedy(available, conflicts)


class ScaleEvidence:
    study = "scale"
    cameras = SENSORS

    def __init__(self, path):
        self.plan = schedule("scale", SENSORS)
        self.registrations = {}
        self.sources = {}
        self.frames = {}
        self.singles = {}
        self.pairs = {}
        self.rosters = {}
        self.groups = {}
        self.queries = {}
        for row in lines(path, "FRIPGQ"):
            self.read(row)
        self.validate()

    def read(self, row):
        if row[0] == "F":
            unique(self.frames, (row[1], row[2]), read_frame(row, self.plan))
        elif row[0] == "R":
            _, ds, key, src, ids, status = row
            v = self.plan[ds, key]
            check(v.mode == "reference" and src == f"{v.profile}-650", "source")
            check(
                status in ("registered", "overlap", "incomplete", "inconsistent"),
                "registration",
            )
            original = self.sources.get(src, "-").strip("-")
            updated = original + (v.subject if status == "registered" else "")
            check(ids == (updated or "-"), "registration state")
            unique(self.registrations, (ds, key), (src, ids, status))
            self.sources[src] = ids
        elif row[0] == "I":
            _, src, name, status = row
            check(
                status in ("registered", "incomplete", "inconsistent"),
                "independent status",
            )
            unique(self.singles, (src, name), status)
            if status == "registered":
                unique(self.rosters, f"single-{name}-{src}", name)
        elif row[0] == "P":
            _, src, a, b, blocked, high, median, count = row
            high = number(high, -1, 1)
            median = number(median, -1, 1)
            k = int(count)
            check(
                a != b
                and blocked in ("0", "1")
                and high >= median
                and 0 <= k <= 25
                and int(blocked) == int(k > 0),
                "pair evidence",
            )
            unique(self.pairs, (src, *sorted([a, b])), (k, high, median))
        elif row[0] == "G":
            _, src, method, attempted, ids = row
            check(attempted == order(method, len(attempted)), "prefix")
            name = f"{method}-{len(attempted)}-{src}"
            unique(self.groups, name, (src, method, attempted))
            unique(self.rosters, name, ids)
        else:
            _, ds, key, src, *_ = row
            unique(
                self.queries,
                (ds, key, src),
                read_query(row, self.plan[ds, key], self.rosters),
            )

    def validate(self):
        refs = {key for key, v in self.plan.items() if v.mode == "reference"}
        sources = {f"{name}-650" for name in SENSORS}
        check(
            self.registrations.keys() == refs and self.sources.keys() == sources,
            "reference count",
        )
        check(
            len(self.frames) == sum(len(v.frames) for v in self.plan.values()),
            "frame count",
        )
        check(
            self.singles.keys() == {(src, k) for src in sources for k in CANDIDATES},
            "single count",
        )
        check(
            self.groups.keys()
            == {f"{m}-{size}-{s}" for s in sources for size in SIZES for m in METHODS},
            "gallery count",
        )
        pair_ids = set()
        for src in sources:
            active = {k for k in CANDIDATES if self.singles[src, k] == "registered"}
            pair_ids.update((src, a, b) for a, b in combinations(sorted(active), 2))
            conflicts = {
                (a, b) for (s, a, b), (n, _, _) in self.pairs.items() if s == src and n
            }
            for key, (s, method, attempted) in self.groups.items():
                if s == src:
                    check(
                        self.rosters[key]
                        == expected(method, attempted, active, conflicts),
                        "alternate gallery",
                    )
            check(self.rosters[f"seq-15-{src}"] == self.sources[src], "final gallery")
        check(self.pairs.keys() == pair_ids, "pair count")
        check(
            len(self.queries) == (len(self.plan) - len(refs)) * len(self.rosters),
            "query count",
        )
        for (ds, key), visit in self.plan.items():
            complete = all(
                self.frames[ds, f"{key}_{i:04}"].extracted
                for i in range(len(visit.frames))
            )
            if visit.mode == "reference":
                src, _, status = self.registrations[ds, key]
                solo = self.singles[src, visit.subject]
                check(
                    (status == "incomplete")
                    == (solo == "incomplete")
                    == (not complete),
                    "registration data",
                )
                check(
                    (status if status != "overlap" else "registered") == solo,
                    "independent conflict",
                )
                continue
            for source, ids in self.rosters.items():
                q = self.queries[ds, key, source]
                check((q.reason == "incomplete") == (not complete), "visit evidence")
                if complete:
                    check((ids == "-") == (q.reason == "empty"), "empty diagnostic")
