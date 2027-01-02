"""Pair fixed, complete traces before scoring any optical intervention."""

from collections import defaultdict

from compare_direct import GOOD
from compare_repeat import frame_values
from compare_rosters import cell, cohort
from compare_safety import safety_status
from compare_scope import qualified
from fifth_specs import SLOTS
from observations import check


def target(visit):
    # The schedule describes the source capture. The arm specifies its change.
    return visit.mode == "probe" and visit.frames[0].people[0].pose.glasses


def same_controls(left, right):
    for field in ("study", "plan", "registrations", "singles", "rosters", "pairs"):
        check(getattr(left, field) == getattr(right, field), f"changed {field}")
    check(left.queries.keys() == right.queries.keys(), "missing paired decision")
    a, b = frame_values(left), frame_values(right)
    check(a.keys() == b.keys(), "missing paired frame")
    for k, frame in a.items():
        if not target(frame.visit):
            check(frame == b[k], "unchanged frame differs")
    for k, old in left.queries.items():
        if not target(old.visit):
            check(old == right.queries[k], "unchanged query differs")


def paired_rows(left, right):
    """Gains and losses count in both directions. Never take the better answer."""
    same_controls(left, right)
    enrolled = {v.subject for v in left.plan.values() if v.mode == "reference"}
    outsiders = {v.subject for v in left.plan.values()} - enrolled - set("EF")
    groups = defaultdict(list)
    for key, old in left.queries.items():
        new = right.queries[key]
        check(
            (old.visit, old.source, old.ids) == (new.visit, new.source, new.ids),
            "unpaired visits",
        )
        sample = (key, old, new)
        groups["all", "all"].append(sample)
        if not target(old.visit):
            groups["unchanged", "all"].append(sample)
            continue
        visit = old.visit
        name = SLOTS[visit.subject] if left.study == "fifth" else visit.subject
        groups["optical", "all"].append(sample)
        groups["subject", name].append(sample)
        groups["camera", visit.profile].append(sample)
        groups["cohort", cohort(old, enrolled, outsiders)].append(sample)
        if old.source == f"{visit.profile}-650":
            groups["primary", visit.profile].append(sample)
    for (scope, value), data in sorted(groups.items()):
        counts = cell([q for _, _, q in data])
        previous = cell([q for _, q, _ in data])
        gains = losses = 0
        for _, old, new in data:
            a = safety_status(old) in GOOD
            b = safety_status(new) in GOOD
            gains += b and not a
            losses += a and not b
        check(counts["hits"] - previous["hits"] == gains - losses, "net change")
        members = {k[:2] for k, _, q in data if q.category == "member"}
        matched = {k[:2] for k, _, q in data if q.outcome == "correct"}
        yield {
            "scope": scope,
            "key": value,
            "visits": len({k[:2] for k, _, _ in data}),
            "member_visits": len(members),
            "missed_on_every_roster": len(members - matched),
            **counts,
            "member_95": qualified(counts["correct"], counts["members"]),
            "outside_95": qualified(counts["explicit_unknown"], counts["nonmembers"]),
            "before_correct": previous["correct"],
            "before_explicit_unknown": previous["explicit_unknown"],
            "before_blocked": previous["blocked"],
            "gains": gains,
            "losses": losses,
        }
