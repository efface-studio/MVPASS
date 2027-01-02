"""Strictly join the additional measurements to the unmodified stress controls."""

from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory

from arc import PROFILES, SUBJECTS, TRANSFER_CAMERAS
from arc_mix import Trace
from evidence import Evidence
from oblique import PAIRINGS
from observations import check, read_frame, schedule, unique
from registries import validate_orders

SOURCES = {f"{profile}-{mm}" for profile in TRANSFER_CAMERAS for mm in (650, 1000)}
REGISTER = {(src, who) for src in SOURCES for who in SUBJECTS}
SWAPS = {
    (src, who, other, direction)
    for src, who in REGISTER
    for other in SUBJECTS
    if who != other
    for direction in ("0", "1")
}


def swap_row(row):
    _, src, who, other, direction, count, accepted = row
    key = src, who, other, direction
    check(key in SWAPS, "unplanned substitution")
    check(count in ("0", "31"), "incomplete substitution series")
    mask = int(accepted)
    check(0 <= mask < 1 << int(count), "substitution mask")
    return key, (int(count), mask)


def stage_row(row):
    _, src, who, first, second, status = row
    check((src, who) in REGISTER, "unplanned reference")
    check(
        status
        in {
            "confirmed",
            "incomplete",
            "missing-base",
            "inconsistent",
            "changed",
            "direction",
            "anchor",
        },
        "unknown reference decision",
    )
    counts = int(first), int(second)
    check(all(0 <= c <= 5 for c in counts), "invalid capture count")
    check((status == "incomplete") == (min(counts) < 5), "missing sweep frames")
    return (src, who), (*counts, status)


def scenario(pair):
    if pair is None:
        return "stress", PROFILES
    check(pair in PAIRINGS, "unknown transfer pairing")
    return "oblique", PAIRINGS[pair]


class ArcLog:
    def __init__(self, path: Path, pair=None):
        study, cameras = scenario(pair)
        plan = schedule("arc", cameras)
        self.extra = {}
        self.registrations = {}
        self.swaps = {}
        self.paths = {}
        with TemporaryDirectory() as folder:
            supported = Path(folder) / "supported.tsv"
            direct = Path(folder) / "direct.tsv"
            raw = Path(folder) / "mixed-direct.tsv"
            accepted = Path(folder) / "mixed-banks.tsv"
            with (
                raw.open("w", encoding="utf-8") as r,
                accepted.open("w", encoding="utf-8") as a,
                path.open(encoding="utf-8") as stream,
                supported.open("w", encoding="utf-8") as s,
                direct.open("w", encoding="utf-8") as d,
            ):
                trace = Trace(r, a)
                for line in stream:
                    row = line.rstrip("\n").split("\t")
                    if trace.consume(row):
                        continue
                    kind = row[0]
                    if kind == "F" and row[1].startswith("arc-"):
                        sample = read_frame(row, plan)
                        check(
                            (sample.phase == "ok") == sample.extracted,
                            "bad sweep quality",
                        )
                        unique(self.extra, (row[1], row[2]), sample)
                    elif kind == "E":
                        unique(self.registrations, *stage_row(row))
                    elif kind == "X":
                        unique(self.swaps, *swap_row(row))
                    elif kind == "T":
                        _, ds, key, active, groups = row
                        check(active in ("0", "1"), "invalid view decision")
                        unique(self.paths, (ds, key), (int(active), int(groups)))
                    elif kind == "D":
                        d.write("Q" + line[1:])
                    elif kind == "Q":
                        s.write(line)
                    else:
                        check(kind in {"F", "R", "I", "P", "O"}, "unknown event")
                        s.write(line)
                        d.write(line)
            self.candidate = Evidence(supported, study, cameras)
            self.direct = Evidence(direct, study, cameras)
            self.mixtures = trace.verify(self.candidate, raw, accepted)
        validate_orders(self.candidate)
        check(self.candidate.rosters == self.direct.rosters, "direct roster")
        check(len(self.extra) == len(plan) * 5, "missing rotation frame")
        self.check_counts()

    def check_counts(self):
        cameras = set(self.candidate.cameras)
        expected = {k for k in REGISTER if k[0].split("-")[0] in cameras}
        subsets = {k for k in SWAPS if k[:2] in expected}
        check(self.registrations.keys() == expected, "missing confirmation")
        check(self.swaps.keys() == subsets, "missing substitution")
        scheduled = {k for k, v in self.candidate.plan.items() if v.mode == "probe"}
        check(self.paths.keys() == scheduled, "missing path choice")
        counts = Counter()
        for sample in self.extra.values():
            v = sample.visit
            counts[f"{v.profile}-{v.mm}", v.subject, v.condition] += int(
                sample.extracted
            )
        for (src, who), result in self.registrations.items():
            expected = tuple(counts[src, who, k] for k in ("viewL", "viewR"))
            check(result[:2] == expected, "reference count mismatch")
            if min(expected) == 5:
                check(
                    (result[2] == "missing-base")
                    == (self.candidate.singles[src, who] == "incomplete"),
                    "base availability mismatch",
                )
            if result[2] == "confirmed":
                check(
                    self.candidate.singles[src, who] == "registered",
                    "invalid base admitted",
                )
        for (src, who, other, sign), (count, _) in self.swaps.items():
            complete = all(
                self.registrations[src, person][int(sign)] == 5
                for person in (who, other)
            )
            check(count == 31 * int(complete), "skipped substitution")
        available = sum(
            ids != "-"
            and all(
                self.registrations["-".join(name.split("-")[-2:]), i][-1] == "confirmed"
                for i in ids
            )
            for name, ids in self.candidate.rosters.items()
        )
        for (ds, key), (active, used) in self.paths.items():
            check(used == active * available, "invalid gallery routing")
            if active:
                check(
                    all(
                        self.candidate.frames[ds, f"{key}_{i:04}"].extracted
                        for i in range(3)
                    ),
                    "incomplete turn",
                )
