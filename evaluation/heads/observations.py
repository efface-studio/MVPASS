"""Validate frame metadata before measuring detection or extraction."""

import math
from dataclasses import dataclass
from pathlib import Path

from camera import CAMERAS
from produce import visits
from protocol import Visit

HOLDOUT = "EFKL"
STUDIES = {
    "smoke": ("fhd",),
    "core": tuple(CAMERAS),
    "extended": ("fhd", "hd"),
    "stress": ("fhd", "hd"),
    "bands": ("fhd",),
}
COLUMNS = {
    "F": 11,
    "R": 6,
    "Q": 8,
    "I": 4,
    "P": 8,
    "O": 4,
    "G": 5,
    "B": 5,
    "T": 12,
    "M": 10,
    "D": 4,
}


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def number(value, low=0.0, high=math.inf):
    val = float(value)
    check(math.isfinite(val) and low <= val <= high, "invalid number")
    return val


def lines(path: Path, types):
    with path.open(encoding="utf-8") as stream:
        for index, line in enumerate(stream, 1):
            cells = line.rstrip("\r\n").split("\t")
            check(
                cells[0] in types and len(cells) == COLUMNS.get(cells[0]),
                f"{path.name}:{index}: unexpected row",
            )
            yield cells


def unique(d, key, value):
    check(key not in d, f"duplicate {key}")
    d[key] = value


def schedule(study, cameras):
    return {
        (f"{study}-{cam}", f"{i:05}"): visit
        for cam in cameras
        for i, visit in enumerate(visits(study, cam))
    }


@dataclass(frozen=True)
class Frame:
    visit: Visit
    position: int
    faces: int
    width: int
    center: int
    phase: str
    extracted: bool
    ready: bool
    pad: float | None
    ms: float


def read_frame(cells, plan):
    _, dataset, tag, n, w, x, phase, vector, ready, score, ms = cells
    visit = plan[dataset, tag[:5]]
    pos = int(tag[6:])
    check(tag == f"{tag[:5]}_{pos:04}" and 0 <= pos < len(visit.frames), "bad frame")
    camera = CAMERAS[visit.profile]
    count, width, center = int(n), int(w), int(x)
    check(
        count >= 0 and 0 <= width <= camera.width and -1 <= center < camera.width,
        "bounds",
    )
    check(vector in ("0", "1") and ready in ("0", "1") and bool(phase), "flags")
    check(
        vector != "1" or (count > 0 and width > 0 and center >= 0), "unlocated vector"
    )
    return Frame(
        visit,
        pos,
        count,
        width,
        center,
        phase,
        vector == "1",
        ready == "1",
        None if score == "-" else number(score, 0, 1),
        number(ms),
    )
