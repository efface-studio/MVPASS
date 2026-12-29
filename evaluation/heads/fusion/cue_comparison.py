"""Check one fixed camera trajectory against another without pooling successes."""

import argparse
import os
from pathlib import Path

from admission_summary import table
from admission_trace import check, load, plan
from front_intervals import observations
from rate_replay import MODES


def verify_cameras(reference, guided):
    left = (reference / "rate" / "proof.tsv").read_text(encoding="ascii").splitlines()
    right = (guided / "proof.tsv").read_text(encoding="ascii").splitlines()
    roster = plan("rate-fhd")
    check(len(left) == len(right) == len(roster) + 1, "clip count")
    check(left[0] == right[0], "runner or camera changed")
    for (key, (mm, name)), a, b in zip(roster.items(), left[1:], right[1:], strict=True):
        original, alternative = a.split("\t"), b.split("\t")
        check(len(original) == 4 and len(alternative) == 6, "missing clock signatures")
        check(original[:3] == alternative[:3] == [key, str(mm), name], "clip order")
        check(original[3] != alternative[5], "repeated trajectory")
        for code in [original[3], *alternative[3:]]:
            check(len(code) == 64 and set(code) <= set("0123456789abcdef"), "signature")


def preparation(lines):
    """Compare all 1 s of native-depth preparation and pre-prompt RGB decisions."""
    active = True
    for item in lines:
        fields = item.split("\t")
        if fields[0] == "E":
            active = True
        elif active and fields[0] == "T":
            if int(fields[5]) > 1000:
                active = False
            elif fields[3] == "rgb" and fields[9].partition("|")[0] == "prompt":
                # Random prompts deliberately differ. Compare up to the prompt.
                yield fields[:-2]
                active = False
            else:
                yield fields[:-1]
        elif active and fields[0] == "D":
            yield fields


def outcomes(path, fps, mode):
    events, _ = load(path)
    timing = {item[2]: item[-2] for item in observations(path)}
    expected = "far-fhd" if fps == 15 else "rate-fhd"
    selected = ("negative-" if mode in ("plane", "absent", "rgb") else "light-") + mode
    for event, key in zip(events, plan(expected), strict=True):
        check(
            (event.dataset, event.key, event.source) == (expected, key, selected),
            "wrong run or changed visit order",
        )
        complete = event.state == "registered"
        continuous = timing[event.key] == "continuous"
        yield (
            event.state,
            event.elapsed if complete else "",
            int(complete and event.elapsed <= 5000),
            int(complete and continuous),
            event.drops,
            event.clears,
        )


def compare(reference, guided):
    verify_cameras(reference, guided)
    for fps, control, study in (
        (15, reference, guided / "half"),
        (30, reference / "rate", guided / "rate"),
    ):
        for mode in MODES:
            a, b = (folder / f"{mode}.tsv" for folder in (control, study))
            first, second = (list(preparation(p.read_text().splitlines())) for p in (a, b))
            check(first and first == second, "first second changed")
            entries = plan("far-fhd").items()
            for (key, (mm, _)), old, new in zip(
                entries, outcomes(a, fps, mode), outcomes(b, fps, mode), strict=True
            ):
                yield fps, mm, key, mode, *old, *new


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    for option in ("reference", "guided", "output"):
        parser.add_argument(option, type=Path)
    args = parser.parse_args()
    records = list(compare(args.reference, args.guided))
    labels = ("state", "completed_ms", "within_5s", "continuous", "drops", "clears")
    fields = [f"{group}_{label}" for group in ("original", "guided") for label in labels]
    table(args.output.parent, args.output.name, ["fps", "mm", "visit", "mode", *fields], records)
