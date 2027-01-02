"""Audit an isolated multi-member experiment without treating it as real enrollment."""

import argparse
import os
from collections import Counter, defaultdict
from pathlib import Path

from admission_summary import table
from admission_trace import OUTCOMES, check, plan
from motion import ATTEMPTS, VISITORS

METHODS = ("direct", "region", "review")
ARMS = ("base", "front", "pool")
ORDER = ("ascending", "descending")
VISIT_RANGES = (500, 1000, 1500, 2000)


def outcome(subject, members, state, selection, duplicate=False):
    """A missing sample, a held decision and a real rejection remain separate."""
    success = "strong" if duplicate else "match"
    negative = "weak" if duplicate else "unknown"
    check((state == success) == (selection != "-"), "missing or unexpected winner")
    if selection != "-":
        check(selection in members, "winner outside gallery")
        return "correct" if subject == selection else "wrong"
    if state == negative:
        return "missed" if subject in members else "rejected"
    check(
        state
        in {"unfinished", "changed", "ambiguous", "presentation", "incomplete", "inconsistent"},
        "unexpected verdict",
    )
    return state


def groups():
    return {
        f"{arm}-{order}-{mm}": (arm, order, mm)
        for arm in ARMS
        for order in ORDER
        for mm in (650, 1000, 1500, 2000)
    }


def counted(rows, fields):
    states = [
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
    ]
    header = [*fields, "total", *states]
    yield header
    for key, counts in sorted(rows.items()):
        row = [counts[k] for k in states]
        check(sum(row) == counts.total(), "unknown verdict in summary")
        yield [*key, sum(row), *row]


def load_gallery(path):
    captures, members, decisions, duplicates, scans = {}, {}, {}, {}, {}
    dups, visits = defaultdict(Counter), defaultdict(Counter)
    armed = groups()
    terminal = False
    settings = {dataset: plan(dataset) for dataset in ("laps-fhd", "far-fhd")}
    visit_labels = {
        f"{index:05}": (person, mm)
        for index, (person, mm) in enumerate(
            ((x, r) for x in VISITORS for r in VISIT_RANGES), 2 * len(ATTEMPTS)
        )
    }
    for line in path.read_text(encoding="utf-8").splitlines():
        check(not terminal, "data after summary")
        fields = line.split("\t")
        kind = fields[0]
        if kind == "T":
            continue  # The independent admission study audits the frame trace.
        if kind == "C":
            _, dataset, key, mm, status, ms, count = fields
            m, person = settings[dataset][key]
            check(m == int(mm) and (m, person) not in captures, "unexpected capture")
            check(status in OUTCOMES and int(ms) >= 0 and 0 <= int(count) <= 3, "invalid capture")
            if status == "registered":
                check(int(count) == 3, "missing frontal evidence")
            captures[m, person] = status
        elif kind == "A":
            _, name, person, status, selected, group = fields
            arm, order, mm = armed[name]
            index = sum(key[0] == name for key in decisions)
            expected = sorted(ATTEMPTS, reverse=order == "descending")
            check(index < len(expected) and person == expected[index], "unexpected admission order")
            check((arm == "pool") == (status == "control"), "pool is diagnostic only")
            check(
                status in {"weak", "strong", "ambiguous", "incomplete", "control"}, "bad admission"
            )
            previous = members.get(name, "")
            captured = captures[mm, person] == "registered"
            if arm != "pool":
                check(captured == (status != "incomplete"), "capture/admission mismatch")
                check((selected != "-") == (status == "strong"), "invalid overlap winner")
            added = captured and status in {"weak", "control"}
            check(group == previous + (person if added else ""), "gallery mismatch")
            if selected != "-":
                check(selected in previous, "invalid overlap")
            members[name] = group
            decisions[name, person] = status
        elif kind == "U":
            _, name, group, person, mm, status, selected = fields
            _, _, source = armed[name]
            check(
                group == members[name] and (int(mm), person) in captures, "bad registration replay"
            )
            key = name, person, int(mm)
            check(key not in duplicates, "duplicate registration replay")
            duplicates[key] = status, selected
            cohort = (
                "not-in-gallery"
                if person not in group
                else ("same-clip" if source == int(mm) else "other-distance")
            )
            dups[name, group, cohort][outcome(person, group, status, selected, True)] += 1
        elif kind == "Q":
            _, dataset, key, mm, person, name, group, method, status, selected, _ = fields
            check(dataset == "laps-fhd" and visit_labels[key] == (person, int(mm)), "scan plan")
            check(group == members[name] and method in METHODS, "scan gallery")
            tag = name, key, method
            check(tag not in scans, "duplicate scan")
            scans[tag] = status, selected
            cohort = (
                "member" if person in group else "external" if person not in ATTEMPTS else "held"
            )
            visits[name, group, method, cohort][outcome(person, group, status, selected)] += 1
        elif kind == "Z":
            check(list(map(int, fields[1:])) == [32, len(armed), len(visit_labels)], "summary")
            terminal = True
        else:
            raise ValueError("unexpected record")
    check(
        terminal and captures.keys() == {(m, p) for x in settings.values() for m, p in x.values()},
        "incomplete study",
    )
    check(len(decisions) == len(armed) * len(ATTEMPTS), "missing ordered outcome")
    check(len(duplicates) == len(armed) * len(captures), "missing duplicate control")
    check(len(scans) == len(armed) * len(visit_labels) * len(METHODS), "missing scan")
    for name, (arm, order, mm) in armed.items():
        reverse = f"{arm}-descending-{mm}"
        if order != "ascending" or set(members[name]) != set(members[reverse]):
            continue
        for key in visit_labels:
            for method in METHODS:
                check(
                    scans[name, key, method] == scans[reverse, key, method], "order-dependent scan"
                )
        for distance, person in captures:
            check(
                duplicates[name, person, distance] == duplicates[reverse, person, distance],
                "order-dependent duplicate",
            )
    return members, decisions, dups, visits


def summarize(path, destination):
    members, decisions, duplicates, scans = load_gallery(path)
    destination.mkdir(mode=0o700, parents=True, exist_ok=False)
    table(
        destination,
        "orders.csv",
        ["source", "members", "count", "weak", "strong", "ambiguous", "incomplete", "control"],
        (
            (
                name,
                strings,
                len(strings),
                *(
                    sum(v == s for (k, _), v in decisions.items() if k == name)
                    for s in ("weak", "strong", "ambiguous", "incomplete", "control")
                ),
            )
            for name, strings in sorted(members.items())
        ),
    )
    for filename, data, fields in [
        ("duplicates", duplicates, ["source", "members", "cohort"]),
        ("scans", scans, ["source", "members", "method", "cohort"]),
    ]:
        rows = counted(data, fields)
        table(destination, filename + ".csv", next(rows), rows)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("path", type=Path)
    parser.add_argument("destination", type=Path)
    options = parser.parse_args()
    summarize(options.path, options.destination)
