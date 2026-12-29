"""Compare two registration experiments on identical virtual captures."""

import re
from collections import Counter

from enrollment_light import COLUMNS as LIGHT_TABLES
from enrollment_light import CONTROL, COUNTS, DISTANCES, OUT, POSITIONS
from gallery_review import SIZE, non_negative, read
from observations import check, unique

SERIES = ("laps-fhd", "far-fhd")
MEMBERS = ("repeat", "alternate")
ROLES = ("solo", "other", "ascending", "descending", *MEMBERS)
NEGATIVE = tuple("negative-" + s for s in CONTROL)
RESULTS = (
    "eligible_new",
    "duplicate_blocked",
    "wrong_duplicate",
    "duplicate_missed",
    "ambiguous",
    "unfinished",
    "interrupted",
    "presentation",
    "inconsistent",
    "premature",
    "control_passed",
)
TOTALS = (
    "attempts",
    "frames",
    "detected_frames",
    "detected_attempts",
    "completed_capture",
    *RESULTS,
    "dropped",
    "reset",
    "changed_capture",
)
INDEX = "record,kind,sha256"
SUPPORT = {
    "outcomes": "dataset,mm,role," + ",".join(TOTALS),
    "first-change": "dataset,mm,original,first_divergence,isolated_peak,attempts",
    "checksums": INDEX,
}


def signatures(rows):
    found = {}
    for item in rows:
        digest = item["sha256"]
        check(re.fullmatch("[0-9a-f]{64}", digest), "invalid source digest")
        unique(found, item["record"], digest)
    return found


def verify_inputs(before, after):
    """Verify shared source identities, not arbitrarily named local files."""
    baseline = {
        "baseline/" + part: f"trace/{part}/diagnostic.tsv" for part in ("near", "far")
    }
    same = (*SERIES, *(s + "/frames.tsv" for s in SERIES), "far-fhd/clips.tsv")
    separate = ("runner/deferred", "trace/near", "trace/far")
    check(set(after) == {*baseline, *same, *separate}, "unexpected registration digest")
    for name, ref in {**baseline, **{key: key for key in same}}.items():
        check(before.get(ref) == after[name], "different registration source")
    check(
        len({after[k] for k in separate}) == len(separate)
        and all(after[k] not in before.values() for k in separate),
        "reused baseline trace",
    )


def comparison(original, current):
    first = {}
    for r in original["distances"]:
        d = r["dataset"]
        role = r["scenario"]
        if d in SERIES and r["mode"] == "C4c" and role in ROLES + NEGATIVE:
            unique(first, (d, int(r["mm"]), role), non_negative(r, COUNTS))
    expected = {
        (d, m, r) for d in SERIES for m in DISTANCES[d] for r in ROLES + NEGATIVE
    }
    check(first.keys() == expected, "incomplete immediate registration")
    paired = {}
    for row in current["outcomes"]:
        role = row["role"]
        key = row["dataset"], int(row["mm"]), role
        check(key in first, "unmatched follow-up")
        old = first[key]
        new = non_negative(row, TOTALS)
        total = SIZE * (SIZE - 1) if role == "other" else SIZE
        check(
            old["attempts"] == total == new["attempts"] == sum(new[k] for k in RESULTS)
            and total == sum(old[k] for k in OUT),
            "registration denominator",
        )
        is_same = role in MEMBERS
        is_control = role in NEGATIVE
        check(
            new["eligible_new"] == 0 or not (is_same or is_control),
            "unexpected candidate",
        )
        check(new["duplicate_blocked"] == 0 or is_same, "wrong member group")
        check(new["control_passed"] == 0 or is_control, "misplaced control")
        check(
            new["frames"] >= total
            and new["detected_frames"] <= new["frames"]
            and new["detected_attempts"] <= min(new["detected_frames"], total)
            and new["reset"] <= new["dropped"] <= total
            and new["changed_capture"] <= total
            and new["eligible_new"] + new["duplicate_blocked"]
            <= new["completed_capture"]
            <= new["detected_attempts"],
            "inconsistent registration telemetry",
        )
        unique(
            paired,
            key,
            {
                "camera": key[0],
                "mm": key[1],
                "role": role,
                "before_new": old["registered"],
                "before_duplicate": old["enrolled"],
                "before_similar": old["similar"],
                "before_unfinished": old["unfinished"],
                **new,
                "unsafe": sum(
                    new[k]
                    for k in (
                        "duplicate_missed",
                        "wrong_duplicate",
                        "premature",
                        "control_passed",
                    )
                ),
            },
        )
    check(paired.keys() == first.keys(), "incomplete registration experiment")
    changes = {}
    observed = Counter()
    for r in current["first-change"]:
        source = (r["dataset"], int(r["mm"]), "other")
        state = r["original"]
        pose = r["first_divergence"]
        peak = r["isolated_peak"]
        check(
            source in first
            and state in OUT
            and pose in (*POSITIONS, "none", "other", "different-length")
            and peak in ("above", "below"),
            "invalid progress comparison",
        )
        n = non_negative(r, ("attempts",))["attempts"]
        check(n > 0, "missing progress sample")
        unique(changes, (*source, state, pose, peak), r)
        observed[source, state] += n
    check(
        all(
            counts[k] == observed[src, k]
            for src, counts in first.items()
            if src[-1] == "other"
            for k in OUT
        ),
        "registration failure groups do not match",
    )
    return list(paired.values())


def record(report, candidate):
    folder = candidate.folder(report.inputs.root) / "admission"
    earlier, signatures_a = read(
        folder, {"distances": LIGHT_TABLES["distances"], "checksums": INDEX}
    )
    later, signatures_b = read(folder / "deferred", SUPPORT)
    verified = signatures(later["checksums"])
    verify_inputs(signatures(earlier["checksums"]), verified)
    prefix = f"{candidate.platform}/{candidate.version}/admission/"
    for path, digest in signatures_a.items():
        check(
            report.inputs.digests.get(prefix + path, digest) == digest, "changed input"
        )
        report.inputs.digests[prefix + path] = digest
    for path, digest in signatures_b.items():
        report.inputs.digests[prefix + "deferred/" + path] = digest
    key = {**candidate.key, "revision": candidate.deferred_commit}
    report.append("registration_sequence", key, comparison(earlier, later))
    report.append("registration_change", key, later["first-change"])
    report.append("registration_source", key, later["checksums"])
