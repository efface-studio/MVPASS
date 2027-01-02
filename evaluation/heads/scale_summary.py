"""All-gallery safety and scoped diagnostic tables; no replacement of normal registration."""

import json
from collections import defaultdict

from compare_safety import census, safety_status
from observations import check
from scale import METHODS, SENSORS, SIZES


def details(e):
    for name, ids in e.rosters.items():
        if name.startswith("single-"):
            _, person, src = name.split("-", 2)
            method = "single"
            attempted = person
        else:
            src, method, attempted = e.groups[name]
        yield {
            "source": name,
            "camera": src.split("-", 1)[0],
            "method": method,
            "attempts": len(attempted),
            "attempted": attempted,
            "enrolled": len(ids.strip("-")),
            "ids": ids,
        }


def summaries(e):
    meta = {x["source"]: x for x in details(e)}
    cases = defaultdict(list)
    active = defaultdict(list)
    for (ds, key, src), q in e.queries.items():
        m = meta[src]
        group = (m["method"], m["attempts"])
        for scope in ("all", "same" if q.visit.profile == m["camera"] else "cross"):
            cases[*group, scope].append(q)
        active[group].append(m["enrolled"])
    for method in (*METHODS, "single"):
        for size in (1,) if method == "single" else SIZES:
            counts = active[method, size]
            for scope in ("all", "same", "cross"):
                subset = cases.pop((method, size, scope))
                check(subset, "no scaling queries")
                yield {
                    "method": method,
                    "attempts": size,
                    "scope": scope,
                    "min_count": min(counts),
                    "max_count": max(counts),
                    **census(subset),
                }
    check(not cases, "unexpected scaling group")


def mutual(e):
    """D against O and O against D using the exact singleton gallery."""
    for person, other in (("D", "O"), ("O", "D")):
        for scope in ("all", "same", "cross"):
            rows = [
                q
                for q in e.queries.values()
                if q.source.startswith("single-")
                and q.ids == other
                and q.visit.subject == person
                and (
                    scope == "all"
                    or (q.source == f"single-{other}-{q.visit.profile}-650")
                    == (scope == "same")
                )
            ]
            count = sum(e.singles[p + "-650", other] == "registered" for p in SENSORS)
            factor = {"all": len(SENSORS), "same": 1, "cross": len(SENSORS) - 1}[scope]
            check(len(rows) == 4 * count * factor, "missing directional query")
            yield {
                "visitor": person,
                "reference": other,
                "scope": scope,
                **census(rows),
            }


def certificates(e):
    for (ds, key, src), q in e.queries.items():
        yield {
            "source": src,
            "roster": q.ids,
            "camera": q.visit.profile,
            "visit": key,
            "visitor": q.visit.subject,
            "condition": q.visit.condition,
            "verdict": safety_status(q),
            "status": q.reason,
            "chosen": q.winner,
            "diagnostic": json.dumps(q.scores, allow_nan=False, separators=(",", ":")),
        }


def evidence_frames(e):
    for (source, frame), f in e.frames.items():
        yield {
            "input": source,
            "frame": frame,
            "task": f.visit.mode,
            "person": f.visit.subject,
            "width": f.width,
            "phase": f.phase,
            "faces": f.faces,
            "extracted": int(f.extracted),
            "pad": f.pad,
            "frame_ms": f.ms,
        }


def pairs(e):
    for (src, a, b), (n, high, mid) in sorted(e.pairs.items()):
        yield {
            "source": src,
            "a": a,
            "b": b,
            "overlap_count": n,
            "max": high,
            "median": mid,
        }
