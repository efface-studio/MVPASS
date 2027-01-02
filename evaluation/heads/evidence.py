"""Join the complete enrollment and query history to the scheduled ground truth."""

from pathlib import Path

from decision import check_ids, read_query
from observations import STUDIES, check, lines, number, read_frame, schedule, unique


class Evidence:
    def __init__(self, path: Path, study: str, cameras=None):
        self.study = study
        self.cameras = cameras or STUDIES[study]
        self.plan = schedule(study, self.cameras)
        allowed = {v.subject for v in self.plan.values() if v.mode == "reference"}
        self.frames = {}
        self.registrations = {}
        self.rosters = {}
        self.singles = {}
        self.pairs = {}
        self.queries = {}
        for row in lines(path, "FRQIPO"):
            kind = row[0]
            if kind == "F":
                unique(self.frames, (row[1], row[2]), read_frame(row, self.plan))
            elif kind == "R":
                _, ds, key, src, ids, status = row
                v = self.plan[ds, key]
                check(
                    v.mode == "reference" and src == f"{v.profile}-{v.mm}",
                    "registration source",
                )
                check_ids(ids, allowed)
                before = self.rosters.get(src, "-").strip("-")
                check(
                    status in ("registered", "overlap", "incomplete", "inconsistent"),
                    "registration status",
                )
                check(
                    ids.strip("-")
                    == before + (v.subject if status == "registered" else ""),
                    "registration history",
                )
                unique(self.registrations, (ds, key), (src, ids, status))
                self.rosters[src] = ids
            elif kind == "I":
                _, src, subject, status = row
                check(
                    src in self.rosters and len(subject) == 1 and subject in allowed,
                    "invalid subject",
                )
                unique(self.singles, (src, subject), status)
                if status == "registered":
                    unique(self.rosters, "single-" + subject + "-" + src, subject)
            elif kind == "P":
                _, src, lhs, rhs, blocked, hi, med, k = row
                check(
                    lhs < rhs and blocked in ("0", "1") and 0 <= int(k) <= 25,
                    "invalid pair",
                )
                unique(
                    self.pairs,
                    (src, lhs, rhs),
                    (int(blocked), number(hi, -1, 1), number(med, -1, 1), int(k)),
                )
            elif kind == "O":
                _, src, reverse, largest = row
                for prefix, ids in [("reverse-", reverse), ("max-", largest)]:
                    check_ids(ids, allowed)
                    unique(self.rosters, prefix + src, ids)
            elif kind == "Q":
                _, ds, key, src, *_ = row
                unique(
                    self.queries,
                    (ds, key, src),
                    read_query(row, self.plan[ds, key], self.rosters),
                )
        self.check_counts()

    def check_counts(self):
        references = {k for k, v in self.plan.items() if v.mode == "reference"}
        check(self.registrations.keys() == references, "missing registrations")
        check(
            len(self.frames) == sum(len(v.frames) for v in self.plan.values()),
            "missing frames",
        )
        basic = {f"{p}-{mm}" for p in self.cameras for mm in (650, 1000)}
        check(basic <= set(self.rosters), "missing gallery")
        # Original baseline predates order controls. Require controls elsewhere.
        if self.singles or self.study not in ("core", "smoke"):
            for src in basic:
                subjects = {
                    self.plan[k].subject
                    for k, r in self.registrations.items()
                    if r[0] == src
                }
                active = sorted(
                    id for id in subjects if self.singles[src, id] == "registered"
                )
                check(
                    "reverse-" + src in self.rosters and "max-" + src in self.rosters,
                    "missing controls",
                )
                for i, a in enumerate(active):
                    for b in active[i + 1 :]:
                        check((src, a, b) in self.pairs, "missing pair")
        n = len(self.plan) - len(references)
        check(len(self.queries) == n * len(self.rosters), "missing queries")
        for (ds, key), visit in self.plan.items():
            if visit.mode != "probe":
                continue
            ready = all(self.frames[ds, f"{key}_{i:04}"].extracted for i in range(3))
            check(
                all(
                    (self.queries[ds, key, src].reason == "incomplete") != ready
                    for src in self.rosters
                ),
                "inconsistent missing samples",
            )

    def select(self, prefix="", mm=650, camera=None):
        """Exactly one comparison per visit, no pooled galleries."""
        return [
            self.queries[ds, key, f"{prefix}{camera or v.profile}-{mm}"]
            for (ds, key), v in self.plan.items()
            if v.mode == "probe"
        ]
