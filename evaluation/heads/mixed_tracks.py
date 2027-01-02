"""Audit development controls in which one of three observations changes identity."""

import gzip
from collections import defaultdict
from dataclasses import dataclass
from itertools import permutations

from observations import check

# Byte 0 denotes missing evidence. Unsafe selections use their ASCII label.
HELD = ("unknown", "changed", "ambiguous", "incomplete", "empty")
NO_WINNER = {reason: i for i, reason in enumerate(HELD, 1)}
DEVELOPMENT = (
    "third",
    "scale",
    "core",
    "holdout",
    "blind",
    "extended",
    "bands",
    "stress",
    "oblique",
)


def scenes(study):
    return ("single", "foreground", "tie") if study == "stress" else ("single",)


def scene_type(study, visit):
    """Crowd controls refer to a change in camera inputs, not a unique true identity."""
    kind = visit.condition.split("-")[0]
    if study != "stress" or kind not in {"pair", "group", "tie"}:
        check(all(len(f.people) == 1 for f in visit.frames), "unexpected crowd")
        return "single"
    for f in visit.frames:
        check(len(f.people) == (3 if kind == "group" else 2), "mixed crowd size")
        front, *others = f.people
        check(front.label == visit.subject, "mixed foreground label")
        for other in others:
            check(
                (other.distance == front.distance)
                if kind == "tie"
                else (other.distance > front.distance),
                "mixed foreground depth",
            )
    return "tie" if kind == "tie" else "foreground"


@dataclass(frozen=True)
class Track:
    camera: str
    available: bool
    offset: int
    scene: str


class MixedPlan:
    """Generate every eligible comparison before reading either set of decisions."""

    def __init__(self, evidence, study):
        check(study in DEVELOPMENT, "mixtures require a disclosed development set")
        self.study = study
        self.evidence = evidence
        self.sources = defaultdict(dict)
        for name in sorted(evidence.rosters):
            local = self.sources[name.split("-")[-2]]
            local[name] = len(local)
        by_scene = defaultdict(list)
        for (dataset, tag), v in evidence.plan.items():
            if v.mode != "probe":
                continue
            check(
                dataset == f"{study}-{v.profile}" and len(v.frames) == 3, "track input"
            )
            scene = scene_type(study, v)
            complete = all(
                evidence.frames[dataset, f"{tag}_{i:04}"].extracted for i in range(3)
            )
            by_scene[
                dataset, scene, v.mm, v.condition, tuple(f.ms for f in v.frames)
            ].append((tag, v.subject, complete))
        self.tracks = {}
        self.size = 0
        for (ds, scene, *_), visits in by_scene.items():
            check(len({subject for _, subject, _ in visits}) > 1, "no eligible donor")
            camera = ds.split("-")[-1]
            check(camera in self.sources, "no references")
            for (a, left, ok_a), (b, right, ok_b) in permutations(visits, 2):
                if left == right:
                    continue
                for i in ("0", "1", "2"):
                    self.tracks[ds, a, b, i] = Track(
                        camera, ok_a and ok_b, self.size, scene
                    )
                    self.size += len(self.sources[camera])
        check(self.size > 0, "no eligible comparisons")

    def read(self, path):
        """Read X only. F and gallery evidence comes from the matching static study."""
        outcomes = bytearray(self.size)
        opener = gzip.open if path.suffix == ".gz" else open
        with opener(path, "rt", encoding="utf-8", newline="") as rows:
            for line in rows:
                fields = line.rstrip("\r\n").split("\t")
                check(len(fields) == 9 and fields[0] == "X", "invalid mixed record")
                _, dataset, first, second, index, source, ids, reason, winner = fields
                track = self.tracks.get((dataset, first, second, index))
                check(track is not None, "unexpected observation replacement")
                pos = self.sources[track.camera].get(source)
                check(
                    pos is not None and self.evidence.rosters[source] == ids,
                    "mixed reference mismatch",
                )
                check(
                    (reason == "incomplete") == (not track.available),
                    "mixed feature mismatch",
                )
                check(
                    (reason == "empty") == (track.available and ids == "-"),
                    "mixed roster mismatch",
                )
                if reason == "match":
                    check(
                        len(winner) == 1
                        and winner != "-"
                        and winner in ids
                        and "A" <= winner <= "Z",
                        "mixed winner",
                    )
                    token = ord(winner)
                else:
                    check(winner == "-" and reason in NO_WINNER, "mixed state")
                    token = NO_WINNER[reason]
                slot = track.offset + pos
                check(not outcomes[slot], "duplicate mixed observation")
                outcomes[slot] = token
        check(0 not in outcomes, "missing mixed record")
        return outcomes


def state(token):
    check(1 <= token <= len(HELD) or 65 <= token <= 90, "unrecorded decision")
    return "match" if token >= 65 else HELD[token - 1]
