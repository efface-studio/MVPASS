"""Identity decisions are distinct from frame quality and detection."""

from dataclasses import dataclass

from observations import HOLDOUT, check, number
from protocol import Visit


@dataclass(frozen=True)
class Query:
    visit: Visit
    source: str
    ids: str
    reason: str
    winner: str
    scores: tuple[float, ...]

    @property
    def category(self):
        if self.visit.condition.startswith("tie-"):
            return "tie"
        if self.visit.subject in self.ids:
            return "member"
        return "unseen" if self.visit.subject in HOLDOUT else "not_in_gallery"

    @property
    def outcome(self):
        if self.winner == "-":
            return self.reason
        if self.category == "tie":
            return "selected"
        if self.category != "member":
            return "false_selection"
        return "correct" if self.winner == self.visit.subject else "wrong_identity"


def read_query(row, v, rosters):
    _, _, _, source, ids, reason, winner, text = row
    check(v.mode == "probe" and rosters[source] == ids, "wrong gallery")
    check(
        (reason == "match" and len(winner) == 1 and winner != "-" and winner in ids)
        or (
            reason in ("unknown", "ambiguous", "incomplete", "empty", "changed")
            and winner == "-"
        ),
        "decision",
    )
    scores = (
        tuple(number(s, -1.00001, 1.00001) for s in text.split(","))
        if text != "-"
        else ()
    )
    check(
        len(scores) == (0 if reason in ("incomplete", "empty") else len(ids)), "scores"
    )
    return Query(v, source, ids, reason, winner, scores)


def check_ids(ids, allowed="ABCDGHIJ"):
    check(
        ids == "-"
        or (bool(ids) and len(set(ids)) == len(ids) and set(ids) <= set(allowed)),
        "invalid gallery",
    )
