"""Counterfactual identity-change controls kept separate from actual visits."""

from collections import Counter, defaultdict

from compare_scope import source_kind
from mixed_tracks import HELD, MixedPlan, scenes, state
from observations import check

FIELDS = (
    "total",
    "direct_selected",
    "prevented",
    "introduced",
    "blocked",
    "recipient",
    "donor",
    "other",
    *HELD,
)


def summary(plan, baseline, candidate, *, scene=None):
    check(len(baseline) == len(candidate) == plan.size, "misaligned track results")
    by_position = defaultdict(Counter)
    events = []
    tracks = Counter()
    ways = {src: source_kind(src) for src in plan.evidence.rosters}
    expected = 0
    for (dataset, recipient, insert, index), track in plan.tracks.items():
        if scene is not None and track.scene != scene:
            continue
        expected += len(plan.sources[track.camera])
        receiving = plan.evidence.plan[dataset, recipient]
        added = plan.evidence.plan[dataset, insert]
        direct_hit = selected = False
        for source, pos in plan.sources[track.camera].items():
            offset = track.offset + pos
            before, after = baseline[offset], candidate[offset]
            old = state(before) == "match"
            verdict = state(after)
            count = by_position[track.camera, ways[source], int(index)]
            count["total"] += 1
            if old:
                count["direct_selected"] += 1
                direct_hit = True
            if verdict != "match":
                count[verdict] += 1
                if old:
                    count["prevented"] += 1
                continue
            selected = True
            winner = chr(after)
            count["blocked"] += 1
            if not old:
                count["introduced"] += 1
            choice = (
                "recipient"
                if winner == receiving.subject
                else "donor"
                if winner == added.subject
                else "other"
            )
            count[choice] += 1
            events.append(
                {
                    "camera": track.camera,
                    "condition": receiving.condition,
                    "mm": receiving.mm,
                    "visit": recipient,
                    "subject": receiving.subject,
                    "inserted_visit": insert,
                    "inserted_subject": added.subject,
                    "frame": int(index),
                    "source": source,
                    "ids": plan.evidence.rosters[source],
                    "direct_selected": chr(before) if old else "-",
                    "winner": winner,
                    "role": choice,
                }
            )
        tracks["tracks"] += 1
        tracks["with_features"] += track.available
        tracks["direct_unsafe"] += direct_hit
        tracks["unsafe"] += selected
    groups = [
        {
            "camera": camera,
            "method": method,
            "frame": index,
            **{k: c[k] for k in FIELDS},
        }
        for (camera, method, index), c in sorted(by_position.items())
    ]
    for r in groups:
        check(
            r["total"] == r["blocked"] + sum(r[k] for k in HELD)
            and r["blocked"] == r["recipient"] + r["donor"] + r["other"]
            and r["blocked"] == r["direct_selected"] - r["prevented"] + r["introduced"],
            "unexplained mixed result",
        )
    total = {k: sum(g[k] for g in groups) for k in FIELDS}
    check(
        expected == total["total"] > 0 and len(events) == total["blocked"],
        "mixed count",
    )
    return {**tracks, **total}, groups, events


def record_tracks(report, candidate, study, evidence, *, first=None):
    plan = MixedPlan(evidence, study)
    direct, selected = (
        plan.read(
            report.inputs.mixed_log(
                candidate, study, direct=value, repeat=first is not None
            )
        )
        for value in (True, False)
    )
    if first is not None:
        previous, old_direct, old_selected = first
        check(
            study == previous.study
            and study in ("scale", "core")
            and plan.sources == previous.sources
            and plan.tracks.keys() == previous.tracks.keys(),
            "different mixture schedule",
        )
        check(
            all(
                track.offset == previous.tracks[key].offset
                for key, track in plan.tracks.items()
            ),
            "misaligned observations",
        )
        check(plan.size == previous.size, "different mixture count")
        total, groups, events = summary(plan, direct, selected)
        key = {**candidate.key, "study": study, "scene": "single"}
        total["changed_direct"] = sum(
            a != b for a, b in zip(old_direct, direct, strict=True)
        )
        total["changed_candidate"] = sum(
            a != b for a, b in zip(old_selected, selected, strict=True)
        )
        report.append("repeat_mixed_summary", key, [total])
        report.append("repeat_mixed_detail", key, groups)
        report.append("repeat_mixed_incidents", key, events)
        return None
    count = 0
    for scene in scenes(study):
        total, groups, events = summary(plan, direct, selected, scene=scene)
        key = {**candidate.key, "study": study, "scene": scene}
        report.append("mixed_summary", key, [total])
        report.append("mixed_detail", key, groups)
        report.append("mixed_incidents", key, events)
        count += total["total"]
    check(count == plan.size, "lost mixed scene")
    return plan, direct, selected
