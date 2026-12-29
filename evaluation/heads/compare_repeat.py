"""Compare same-input replays without inflating the independent trial count."""

from dataclasses import replace
from pathlib import Path

from camera import CAMERAS
from compare_mixed import record_tracks
from compare_order import record_order
from compare_rosters import FRESH, fresh, paired_fresh
from compare_safety import audit_stills, safety_status
from compare_scope import record_scope
from compare_summary import cells, visit_row
from compare_trials import compare, verify_primary
from evidence import Evidence
from observations import check
from registries import validate_orders


def changed(a, b):
    """Count changes including absent or new entries, never just the intersection."""
    return sum(a.get(key) != b.get(key) for key in a.keys() | b.keys())


def differences(first, second):
    """Keep a missing roster or a changed reason observable even if both abstain."""
    for key in sorted(first.keys() | second.keys()):
        dataset, visit, src = key
        a, b = first.get(key), second.get(key)
        if a and b:
            check(a.visit == b.visit, "different repeat input")
            if (a.ids, a.reason, a.winner) == (b.ids, b.reason, b.winner):
                continue
        row = {"dataset": dataset, "visit": visit, "source": src}
        for name, q in (("first", a), ("repeat", b)):
            row[name + "_ids"] = q.ids if q else None
            row[name + "_reason"] = q.reason if q else None
            row[name + "_winner"] = q.winner if q else None
            row[name + "_status"] = safety_status(q) if q else "missing"
        yield row


def frame_values(e):
    return {key: replace(value, ms=0) for key, value in e.frames.items()}


def reproduction(first, second):
    check(first.study == second.study and first.plan == second.plan, "different plan")
    check(first.frames.keys() == second.frames.keys(), "different repeat frames")
    altered = list(differences(first.queries, second.queries))
    both = first.queries.keys() & second.queries.keys()
    a = frame_values(first)
    b = frame_values(second)
    result = {
        "first_queries": len(first.queries),
        "repeat_queries": len(second.queries),
        "paired_queries": len(both),
        "changed_decisions": len(altered),
        "changed_scores": sum(
            first.queries[k].scores != second.queries[k].scores for k in both
        ),
        "changed_rosters": changed(first.rosters, second.rosters),
        "changed_registrations": changed(first.registrations, second.registrations),
        "changed_singles": changed(first.singles, second.singles),
        "changed_pairs": changed(first.pairs, second.pairs),
        "frames": len(a),
        "changed_frames": changed(a, b),
    }
    return result, altered


def repeat_study(report, candidate, study, original_path: Path, original):
    check(study in FRESH or study == "core", "unexpected cohort")
    key = {**candidate.key, "study": study}
    path = report.inputs.source(candidate.platform, study, candidate, repeat=True)
    check(not original_path.samefile(path), "aliased repeat log")
    first, second = (Evidence(p, study, tuple(CAMERAS)) for p in (original_path, path))
    if study == "core":
        check(candidate.direct, "core replay requires a direct control")
        new = verify_primary(second)
        record_repeat(report, candidate, study, first, second)
        if candidate.repeat_core_mixed:
            initial = record_tracks(report, candidate, study, first)
            record_tracks(report, candidate, study, second, first=initial)
        paired = compare(candidate.platform, study, original, new)
        report.append("repeat_core_cells", key, cells(paired))
        report.append("repeat_core_visits", key, map(visit_row, paired))
        report.append("repeat_core_registrations", key, new.registrations)
        return
    validate_orders(first)
    validate_orders(second)
    repeat = fresh(second)
    record_repeat(report, candidate, study, first, second)
    report.append("repeat_cells", key, repeat.cells)
    report.append("repeat_primary", key, paired_fresh(original, repeat))
    report.append("repeat_registrations", key, repeat.registrations)
    report.append("repeat_frames", key, repeat.frames)
    report.append("repeat_scores", key, repeat.scores)


def record_repeat(report, candidate, study, first, second):
    key = {**candidate.key, "study": study}
    check(
        study in candidate.repeats and study == first.study == second.study,
        "unexpected repeat",
    )
    record_order(report, key, second, repeat=True)
    if candidate.direct:
        report.direct(candidate, study, second, repeat=True)
    stats, changes = reproduction(first, second)
    counts, incidents = audit_stills(second)
    record_scope(report, key, second, counts, repeat=True)
    report.append("repeat_summary", key, [{**stats, **counts}])
    report.append("repeat_decisions", key, changes)
    report.append("repeat_incidents", key, incidents)
