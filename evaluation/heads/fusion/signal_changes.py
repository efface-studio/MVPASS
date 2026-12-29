"""Audit two front-depth runs before comparing enrollment progress."""

import argparse
import os
from collections import Counter
from pathlib import Path

from admission_summary import table
from admission_trace import check, plan
from front_signal import matched, read
from neutral_summary import same_inputs

NATIVE_REJECTIONS = {"flat", "sparse", "tooSmall", "format"}


def changes(reference, candidate, *, native_veto=False):
    """A residual filter must never replace an explicit negative observation."""
    check(reference.keys() == candidate.keys(), "different frames")
    distances = plan("far-fhd")
    for key, mode, ms in sorted(reference):
        frame = key, mode, ms
        faces, raw, prior, previous = reference[frame]
        n, source, current, after = candidate[frame]
        check((n, source) == (faces, raw), "different raw sensor observation")
        if native_veto:
            if raw in NATIVE_REJECTIONS:
                check(raw == current == after, "native veto lost")
            else:
                check(prior == current, "unexpected spatial change")
        elif prior != current:
            check(faces == "1" and raw == prior == "uncertain", "changed protected surface")
        yield distances[key][0], key, mode, ms, faces, raw, prior, current, previous, after


def rows(control, study, *, native_veto):
    same_inputs(control / "proof.tsv", study / "proof.tsv")
    arms = []
    for folder in (control, study):
        records = {fps: read(folder / f"{fps}.tsv", fps) for fps in (15, 30)}
        # Validate all common timestamps, including any lighting treatment.
        list(matched(records[15], records[30]))
        arms.append(records)
    for fps in (15, 30):
        for item in changes(arms[0][fps], arms[1][fps], native_veto=native_veto):
            yield fps, *item


def export(control, study, dest, *, native_veto):
    events = list(rows(control, study, native_veto=native_veto))
    transitions = Counter((fps, mm, *evidence) for fps, mm, _, _, _, *evidence in events)
    dest.mkdir(mode=0o700, parents=True, exist_ok=False)
    groups = ["fps", "mm"]
    states = ["faces", "raw", "aligned_before", "aligned_after", "track_before", "track_after"]
    table(
        dest,
        "transitions.csv",
        [*groups, *states, "observations"],
        ((*key, n) for key, n in sorted(transitions.items())),
    )
    table(
        dest,
        "changes.csv",
        [*groups, "visit", "lighting", "ms", *states],
        (event for event in events if event[-4] != event[-3] or event[-2] != event[-1]),
    )


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("--native-veto", action="store_true")
    for name in ("control", "study", "destination"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    export(args.control, args.study, args.destination, native_veto=args.native_veto)
