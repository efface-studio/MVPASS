"""Pair synthetic motion visits by recording AND actual enrolled identities."""

from collections import defaultdict
from types import SimpleNamespace

from metrics import summary

from compare_safety import census, safety_status
from compare_scope import qualified
from observations import check, unique
from timelines import attempts


def index(clips):
    result = {}
    for c in clips:
        if c.visit.mode == "scan":
            unique(result, (c.source, c.visit_id), c)
    return result


def distance_rows(clips):
    """Preserve every trial. Count reused clips separately from unique inputs."""
    by_distance = defaultdict(list)
    for c in index(clips).values():
        by_distance[c.visit.mm].append(c)
    for mm, items in sorted(by_distance.items()):
        totals = census(c.query() for c in items)
        successful = summary(
            c.elapsed for c in items if safety_status(c.query()) == "correct"
        )
        refused = summary(
            c.elapsed for c in items if safety_status(c.query()) == "explicit_unknown"
        )
        processing = summary(f.cpu_ms for c in items for f in c.history)
        yield {
            "mm": mm,
            "recordings": len({c.visit_id for c in items}),
            "trials_with_detection": sum(
                any(f.faces > 0 for f in c.history) for c in items
            ),
            "frames_seen": processing["n"],
            "frames_with_detection": sum(f.faces > 0 for c in items for f in c.history),
            "member_target": qualified(totals["correct"], totals["members"]),
            "rejection_target": qualified(
                totals["explicit_unknown"], totals["nonmembers"]
            ),
            "correct_mean_input_ms": successful["mean"],
            "correct_p95_input_ms": successful["p95"],
            "refused_mean_input_ms": refused["mean"],
            "refused_p95_input_ms": refused["p95"],
            "mean_frame_ms": processing["mean"],
            "p95_frame_ms": processing["p95"],
            **totals,
        }


def scan_groups(clips):
    """Separate controls, sequential enrollment and isolated galleries by distance."""
    groups = defaultdict(list)
    for c in index(clips).values():
        category, mm = c.source.split("-")[0], c.source.split("-")[-1]
        check(
            category in {"capture", "reference", "paired"} and mm in {"650", "1000"},
            "unsupported motion reference",
        )
        groups[category, int(mm)].append(c)
    for (category, mm), items in sorted(groups.items()):
        queries = [c.query() for c in items]
        row = {
            "gallery_type": category,
            "enrollment_mm": mm,
            "sources": len({c.source for c in items}),
            "recordings": len({c.visit_id for c in items}),
            **census(queries),
        }
        for kind in ("unseen", "not_in_gallery"):
            q = [probe for probe in queries if probe.category == kind]
            stats = census(q)
            row[kind] = len(q)
            row[kind + "_refused"] = stats["explicit_unknown"]
            row[kind + "_wrong"] = stats["false_selection"]
            row[kind + "_target"] = qualified(stats["explicit_unknown"], len(q))
        check(
            row["unseen"] + row["not_in_gallery"] == row["nonmembers"]
            and row["unseen_refused"] + row["not_in_gallery_refused"]
            == row["explicit_unknown"],
            "unexplained motion population",
        )
        yield row


def record_sessions(report, key, clips, expected):
    runs = SimpleNamespace(motion={key["study"]: clips})
    registration = list(attempts(runs))
    measured = list(distance_rows(clips))
    groups = list(scan_groups(clips))
    for k in ("registered", "within_5s"):
        check(
            sum(r[k] for r in registration) == expected[k],
            "motion registration mismatch",
        )
    check(
        sum(r["attempts"] for r in registration) == expected["enrollment"],
        "missing motion enrollment",
    )
    for k in (
        "total",
        "members",
        "nonmembers",
        "correct",
        "explicit_unknown",
        "blocked",
        "unfinished",
    ):
        check(sum(r[k] for r in measured) == expected[k], "motion visit mismatch")
        check(sum(r[k] for r in groups) == expected[k], "motion gallery mismatch")
    report.append("motion_enrollment", key, registration)
    report.append("motion_distances", key, measured)
    report.append("motion_galleries", key, groups)


def align(original, candidate):
    before = index(original)
    after = index(candidate)
    for source, key in sorted(before.keys() | after.keys()):
        old = before.get((source, key))
        new = after.get((source, key))
        if old and new:
            check(
                old.visit == new.visit and old.mode == new.mode,
                "different motion input",
            )
            panel = "shared" if old.before == new.before else "roster_changed"
        else:
            panel = "added" if new else "lost"
        yield panel, old, new


def change_rows(pairs):
    for panel, old, new in pairs:
        clip = old or new
        row = {
            "source": clip.source,
            "visit": clip.visit_id,
            "scope": panel,
            "subject": clip.visit.subject,
            "mm": clip.visit.mm,
            "condition": clip.visit.condition,
        }
        for side, c in (("before", old), ("after", new)):
            row.update(
                {
                    side + "_gallery": c.before if c else None,
                    side + "_verdict": safety_status(c.query()) if c else None,
                    side + "_result": c.result if c else None,
                    side + "_selected": c.winner if c else None,
                    side + "_last_input_ms": c.elapsed if c else None,
                    side + "_frames": len(c.history) if c else None,
                }
            )
        yield row


def panels(pairs):
    buckets = defaultdict(list)
    for scope, old, new in pairs:
        buckets[scope].append((old, new))
    for scope, rows in buckets.items():
        for i, side in enumerate(("before", "after")):
            clips = [pair[i] for pair in rows if pair[i] is not None]
            if not clips:
                continue
            yield {
                "scope": scope,
                "side": side,
                "sources": len({c.source for c in clips}),
                **census(c.query() for c in clips),
            }
