"""Reconcile the early single-gallery diagnostic with full development X records.

Only this earlier diagnostic omits visit IDs. Match against the declared
scene, camera, distance, enrollment source, both identities and slot.
Never import it into primary acceptance or rejection statistics.
"""

from argparse import ArgumentParser
from collections import Counter
from pathlib import Path

from compare_rollup import evidence
from mixed_tracks import MixedPlan, state
from observations import check, number, unique


def first_pass(rows):
    controls = {}
    experiments = {}
    for line in rows:
        fields = line.rstrip("\r\n").split("\t")
        check(len(fields) == 8 and fields[0] == "X", "wrong development record")
        _, scene, source, subject, insert, slot, result, raw = fields
        check(
            result in {"unknown", "ambiguous", "changed", "match"}, "unexpected outcome"
        )
        scores = raw.split(",")
        check(len(scores) == 38, "missing development measurements")
        for item in scores:
            number(item, -1.00001, 1.00001)
        key = (scene, source, subject)
        if subject == insert:
            check(slot == "0", "unexpected control")
            unique(controls, key, result)
        else:
            check(slot in {"0", "1", "2"}, "unknown slot")
            unique(experiments, (*key, insert, slot), result)
    check(
        experiments and set(controls) == {k[:3] for k in experiments},
        "unpaired control",
    )
    return experiments, controls


def single_gallery(plan, outcomes):
    check(len(outcomes) == plan.size, "missing X decisions")
    result = {}
    for (ds, first, second, index), track in plan.tracks.items():
        check(
            track.scene == "single" and track.available,
            "requires complete isolated observations",
        )
        start = plan.evidence.plan[ds, first]
        insert = plan.evidence.plan[ds, second].subject
        scene = f"{ds}-{start.mm}-{start.condition}"
        prefix = f"single-{start.subject}-"
        for src, pos in plan.sources[track.camera].items():
            if not src.startswith(prefix):
                continue
            check(
                plan.evidence.rosters[src] == start.subject,
                "single gallery not enrolled",
            )
            key = (scene, src.removeprefix(prefix), start.subject, insert, index)
            unique(result, key, state(outcomes[track.offset + pos]))
    return result


def reconcile(directory, study):
    check(study in {"third", "scale"}, "not a disclosed diagnostic")
    with (directory / "mix" / f"{study}-4a.tsv").open(encoding="utf-8") as rows:
        early, controls = first_pass(rows)
    logs = directory / "c4b"
    plan = MixedPlan(evidence(logs / f"ap-{study}.tsv", study), study)
    full = plan.read(
        logs / ("ap-mixed.tsv" if study == "third" else "ap-mixed-scale.tsv")
    )
    later = single_gallery(plan, full)
    check(early.keys() == later.keys(), "different comparison opportunities")
    return Counter(controls.values()), Counter(
        (result, later[key]) for key, result in early.items()
    )


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("apple", type=Path)
    args = parser.parse_args()
    for study in ("third", "scale"):
        controls, changes = reconcile(args.apple, study)
        print(study, "same", dict(controls), "swapped", dict(changes))
