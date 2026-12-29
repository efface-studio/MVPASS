"""Validate the complete synthetic enrollment trace before computing any rates."""

from dataclasses import dataclass
from math import isfinite

from motion import ATTEMPTS

OUTCOMES = (
    "registered",
    "enrolled",
    "similar",
    "unfinished",
    "inconsistent",
    "presentation",
    "duplicate-not-detected",
)
DISTANCES = {
    "laps-fhd": (650, 1000),
    "far-fhd": (1500, 2000),
    "rate-fhd": (1500, 2000),
    "far-laps-fhd": (1500, 2000),
    "rate-laps-fhd": (1500, 2000),
}


def check(valid, issue):
    if not valid:
        raise ValueError(issue)


def plan(dataset):
    return {
        f"{group * len(ATTEMPTS) + i:05}": (mm, subject)
        for group, mm in enumerate(DISTANCES[dataset])
        for i, subject in enumerate(ATTEMPTS)
    }


def numbers(text, count):
    values = tuple(map(float, text.split(",")))
    check(len(values) == count and all(isfinite(v) and abs(v) <= 1.00001 for v in values), "scores")
    return values


def counts(text):
    values = tuple(map(int, text.split(",")))
    check(len(values) == 5 and all(0 <= v <= 3 for v in values), "direction counts")
    return values


@dataclass(frozen=True)
class Attempt:
    dataset: str
    key: str
    source: str
    before: str
    state: str
    after: str
    elapsed: int
    drops: int
    clears: int
    samples: tuple
    hint: str

    @property
    def scenario(self):
        if self.source.startswith(("negative-", "light-")):
            return self.source
        return self.source.split("-")[0]


def verify_plan(events, pairs):
    """Every requested visit, including incomplete ones, must be accounted for."""
    check(events and len({r.dataset for r in events}) == 1, "dataset")
    roster = plan(events[0].dataset)
    modes = {r.source for r in events}
    full = "solo" in modes
    if not full:
        check(len(modes) == 1 and next(iter(modes)).startswith(("light-", "negative-")), "mode")
    initial = "solo" if full else next(iter(modes))
    expect = {(key, initial): "" for key in roster}
    gallery = {r.key for r in events if r.source == "solo" and r.state == "registered"}
    check(pairs.keys() == {(x, y) for x in gallery for y in gallery}, "comparison matrix")
    actual = {(r.key, r.source): r for r in events}
    check(len(actual) == len(events), "duplicate attempt")
    if full:
        for x in gallery:
            distance, subject = roster[x]
            for y, (other_distance, other) in roster.items():
                if other == subject:
                    mode = "repeat" if x == y else "alternate"
                elif other_distance == distance:
                    mode = "other"
                else:
                    continue
                expect[y, mode + "-" + x] = subject
        for order in ("ascending", "descending"):
            rolling = {}
            for key in sorted(roster, key=lambda k: roster[k][1], reverse=order == "descending"):
                mm = roster[key][0]
                target = key, f"{order}-{mm}"
                expect[target] = rolling.get(mm, "")
                check(target in actual, "missing sequence")
                rolling[mm] = actual[target].after
    check(actual.keys() == expect.keys(), "attempt coverage")
    for target, event in actual.items():
        check(expect[target] == event.before, "previous gallery")
        subject = roster[event.key][1]
        suffix = subject if event.state == "registered" else ""
        check(event.after == event.before + suffix, "identity")
        check(event.state in OUTCOMES, "unexpected status")
        if event.state == "registered":
            check(event.samples == (3,) * 5, "incomplete enrollment")


def load(path):
    events, pairs = [], {}
    pending = None
    current = None
    tick = -1
    index = drops = clears = 0
    previous = (0,) * 5
    for line in path.read_text(encoding="utf-8").splitlines():
        columns = line.split("\t")
        kind = columns[0]
        if kind == "P":
            check(current is None, "comparison during capture")
            _, a, b, raw, paired, oval, balanced = columns
            check((a, b) not in pairs, "duplicate comparison")
            pairs[a, b] = (
                numbers(raw, 25),
                numbers(paired, 25),
                numbers(oval, 5),
                numbers(balanced, 5),
            )
        elif kind == "T":
            _, dataset, frame, sensor, source, ms, _, _, _, _, hint, _ = columns
            key = frame[:5]
            if current is None:
                current = (dataset, key, source)
            check(pending is None and current == (dataset, key, source), "sequence")
            check(frame == f"{key}_{index:04}" and int(ms) > tick, "nonmonotonic frame")
            expected = (
                source.removeprefix("negative-") if source.startswith("negative-") else "mesh"
            )
            check(sensor == expected, "sensor")
            expected_ms = round(index * 1000 / (30 if dataset.startswith("rate-") else 15))
            check(int(ms) == expected_ms, "unexpected capture interval")
            pending = (dataset, frame, source)
            tick = int(ms)
        elif kind == "D":
            _, dataset, frame, source, raw = columns
            check(pending == (dataset, frame, source), "missing observation")
            samples = counts(raw)
            check(
                sum(max(0, b - a) for a, b in zip(previous, samples, strict=True)) <= 1,
                "duplicate frame credit",
            )
            drops += int(any(a > b for a, b in zip(previous, samples, strict=True)))
            clears += int(not any(samples) and any(previous))
            previous = samples
            pending = None
            index += 1
        elif kind == "E":
            _, dataset, key, source, start, state, end, elapsed, regress, reset, final = columns
            check(current == (dataset, key, source) and pending is None, "terminal event")
            check((int(elapsed), int(regress), int(reset)) == (tick, drops, clears), "progress")
            check(previous == counts(final), "last direction counts")
            if state == "unfinished":
                check(
                    tick == (10200 if dataset.endswith("laps-fhd") else 5400), "truncated attempt"
                )
            check(
                start
                and end
                and ("-" not in start or start == "-")
                and ("-" not in end or end == "-"),
                "gallery code",
            )
            events.append(
                Attempt(
                    dataset,
                    key,
                    source,
                    start.replace("-", ""),
                    state,
                    end.replace("-", ""),
                    tick,
                    drops,
                    clears,
                    previous,
                    hint,
                )
            )
            tick = -1
            index = drops = clears = 0
            previous = (0,) * 5
            current = None
        else:
            raise ValueError("unrecognized event")
    check(current is None and pending is None, "truncated trace")
    verify_plan(events, pairs)
    return events, pairs
