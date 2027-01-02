"""Small projections of the validated trial logs. Never export face vectors or camera credentials."""

from statistics import median

from camera import CAMERAS
from conditions import SCENES
from evidence import Evidence
from observations import HOLDOUT, check
from protocol import DISTANCES
from traces import trace


def members(queries, role):
    return [q for q in queries if q.category == role]


def selections(queries):
    roster = members(queries, "member")
    outside = members(queries, "unseen")
    held = members(queries, "not_in_gallery")
    return {
        "member": [sum(q.outcome == "correct" for q in roster), len(roster)],
        "unseen": [sum(q.outcome == "false_selection" for q in outside), len(outside)],
        "held": [sum(q.outcome == "false_selection" for q in held), len(held)],
    }


def frames(evidence, profile):
    groups = {}
    for (dataset, key), f in evidence.frames.items():
        if f.visit.mode == "probe" and f.visit.profile == profile:
            groups.setdefault((dataset, key[:5]), []).append(f)
    return {
        visit: sorted(rows, key=lambda f: f.position) for visit, rows in groups.items()
    }


def cases(evidence, profile):
    """Visits indexed by fixed, reverse-order 0.65 m enrollment, including abstentions."""
    source = "reverse-" + profile + "-650"
    ids = evidence.rosters[source]
    attempts = sorted(s for origin, s in evidence.singles if origin == profile + "-650")
    rows = []
    for (dataset, index), batch in frames(evidence, profile).items():
        q = evidence.queries[dataset, index, source]
        check([f.position for f in batch] == [0, 1, 2], "missing probe")
        check(q.ids == ids and q.category != "tie", "unexpected gallery")
        rows.append(
            {
                "id": q.visit.subject,
                "mm": q.visit.mm,
                "pose": q.visit.condition,
                "category": q.category,
                "outcome": q.outcome,
                "winner": q.winner,
                "scores": dict(zip(q.ids, q.scores)) if q.scores else {},
                "width": [f.width for f in batch],
                "phase": [f.phase for f in batch],
                "valid": [f.extracted for f in batch],
                "time": [round(f.ms, 2) for f in batch],
                "input": f"{profile}/{index}.jpg",
            }
        )
    return {
        "member": ids,
        "unseen": HOLDOUT,
        "not_in_gallery": "".join(s for s in attempts if s not in ids),
        "forward": evidence.rosters[profile + "-650"],
        "rows": rows,
    }


def profiles(evidence):
    selected = evidence.select("", 650)
    reports = []
    for key, camera in CAMERAS.items():
        probes = [q for q in selected if q.visit.profile == key]
        batch = [f for group in frames(evidence, key).values() for f in group]
        sizes = [f.width for f in batch if f.visit.mm == 2000 and f.width > 0]
        reports.append(
            {
                "id": key,
                "pixels": [camera.width, camera.height],
                "fov": camera.long_fov,
                "fps": camera.fps,
                "detected": sum(f.faces > 0 for f in batch),
                "extracted": sum(f.extracted for f in batch),
                "total": len(batch),
                "width": median(sizes) if sizes else None,
                "roster": evidence.rosters[key + "-650"],
                **selections(probes),
            }
        )
    return reports


def stress(evidence):
    clean = evidence.select("reverse-", 650)
    return {
        scene: selections([q for q in clean if q.visit.condition == scene])
        for scene in SCENES
    }


def videos(path, study, channel):
    clips, _ = trace(path, study, channel)
    steps = [c for c in clips if c.visit.mode == "enroll"]
    probes = [
        c for c in clips if c.visit.mode == "scan" and c.source == "reference-650"
    ]
    return {
        "registration": [sum(c.result == "registered" for c in steps), len(steps)],
        "unfinished": [sum(c.result == "unfinished" for c in probes), len(probes)],
        "conflict": sum(c.result == "enrolled" for c in steps),
        **selections([c.query() for c in probes]),
    }


def paired(path):
    """Do not treat re-enrollment of the same face at 1 m as an extra person."""
    clips, _ = trace(path, "laps", "mesh", paired=True)
    attempts = []
    captured = set()
    for c in clips:
        if c.visit.mode != "enroll":
            continue
        if c.result == "registered":
            captured.add(c.visit.subject)
        same = [
            s
            for s in clips
            if s.source == c.source
            and s.visit.mode == "scan"
            and s.query().category == "member"
        ]
        by_distance = {s.visit.mm: s for s in same}
        check(
            (set(by_distance) == set(DISTANCES))
            if c.result == "registered"
            else not same,
            "missing scans",
        )
        attempts.append(
            {
                "id": c.visit.subject,
                "mm": c.visit.mm,
                "elapsed": c.elapsed,
                "status": c.result,
                "scans": [
                    {
                        "status": by_distance[d].query().outcome,
                        "elapsed": by_distance[d].elapsed,
                    }
                    for d in DISTANCES
                ]
                if same
                else [],
            }
        )
    return {
        "attempts": attempts,
        "subjects": len({a["id"] for a in attempts}),
        "registered": len(captured),
        "within5": sum(
            a["status"] == "registered" and a["elapsed"] <= 5000 for a in attempts
        ),
        **selections([c.query() for c in clips if c.visit.mode == "scan"]),
    }


def results(root):
    def engine(prefix):
        def path(study):
            return root / f"{prefix}-{study}.tsv"

        extended = Evidence(path("extended"), "extended")
        return {
            "cases": {key: cases(extended, key) for key in extended.cameras},
            "camera": profiles(Evidence(path("core"), "core")),
            "stress": stress(Evidence(path("stress"), "stress")),
            "rgb": {
                "fhd": videos(
                    path("rgb" if prefix == "ap" else "motion"), "motion", "rgb"
                ),
                "hd": videos(path("short"), "short", "rgb"),
            },
        }

    return {
        "ap": engine("ap"),
        "an": engine("an"),
        "control": {
            key: videos(root / f"ap-{key}.tsv", "motion", key)
            for key in ("mesh", "plane", "absent")
        },
        "pairs": paired(root / "ap-pairs.tsv"),
    }
