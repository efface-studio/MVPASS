"""Validate a track change using the actual bank reached after changing a frame."""

from dataclasses import dataclass
from typing import TextIO

from compare_mixed import summary
from mixed_tracks import MixedPlan
from observations import check


@dataclass
class Trace:
    """Seven-column enrollment X and nine-column recognition X have distinct roles."""

    direct: TextIO
    selected: TextIO
    pairs: int = 0
    pending: tuple[str, ...] | None = None
    totals: tuple[int, ...] | None = None

    def consume(self, row: list[str]) -> bool:
        check(self.totals is None, "data after audit footer")
        tag = row[0]
        if self.pending is not None:
            check(
                tag == "Y" and len(row) == 9 and tuple(row[1:7]) == self.pending,
                "unpaired direct observation",
            )
            self.direct.write("\t".join(["X", *row[1:]]) + "\n")
            self.pending = None
            self.pairs += 1
        elif tag == "X" and len(row) == 9:
            self.selected.write("\t".join(row) + "\n")
            self.pending = tuple(row[1:7])
        elif tag == "Z":
            check(len(row) == 4 and self.pairs > 0, "invalid audit footer")
            self.totals = tuple(int(item) for item in row[1:])
        else:
            check(tag != "Y", "unpaired mixed decision")
            return False
        return True

    def check_totals(self, *, orders, tracks, comparisons):
        check(self.pending is None, "missing direct observation")
        check(
            self.pairs == comparisons and self.totals == (orders, tracks, comparisons),
            "missing or inconsistent mixed controls",
        )

    def verify(self, evidence, direct_path, selected_path):
        if self.totals is None and not self.pairs and self.pending is None:
            return None
        plan = MixedPlan(evidence, evidence.study)
        orders = sum(
            len(evidence.rosters[name]) > 1 and evidence.rosters[name] != "-"
            for _, _, name in evidence.queries
        )
        self.check_totals(orders=orders, tracks=len(plan.tracks), comparisons=plan.size)
        direct, selected = plan.read(direct_path), plan.read(selected_path)
        counts, breakdown, events = summary(plan, direct, selected)
        return MixedResult(
            {"counts": counts, "breakdown": breakdown, "selections": events},
            direct,
            selected,
        )


@dataclass
class MixedResult:
    report: dict
    direct: bytearray
    selected: bytearray
