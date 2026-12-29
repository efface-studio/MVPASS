"""Pair synthetic motion visits by recording AND actual enrolled identities."""

from collections import defaultdict

from compare_safety import census, safety_status
from observations import check, unique


def index(clips):
    result = {}
    for c in clips:
        if c.visit.mode == "scan":
            unique(result, (c.source, c.visit_id), c)
    return result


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
