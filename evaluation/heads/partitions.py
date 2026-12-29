"""Stratify the fixed comparison cohort without double counting registration order."""

from collections import defaultdict

from measures import frame_counts, outcomes, trials


def baseline(group):
    return {
        **frame_counts([f for t in group for f in t.frames]),
        **outcomes([t.query for t in group]),
    }


def static(c):
    for (engine, study), e in c.stills.items():
        groups = defaultdict(list)
        for t in trials(e):
            v = t.visit
            groups["all", None, None, None, None].append(t)
            groups["camera", v.profile, None, None, None].append(t)
            groups["distance", None, v.mm, None, None].append(t)
            groups["condition", None, None, v.condition, None].append(t)
            groups["subject", None, None, None, v.subject].append(t)
            groups["range", v.profile, v.mm, None, None].append(t)
            groups["scene", v.profile, v.mm, v.condition, None].append(t)

        for (scope, camera, mm, condition, subject), group in groups.items():
            yield {
                "engine": engine,
                "study": study,
                "scope": scope,
                "camera": camera,
                "mm": mm,
                "condition": condition,
                "subject": subject,
                **baseline(group),
            }


def transfer(c):
    # The same visits are scored repeatedly here. Contrast the rows, never add.
    for (engine, study), e in c.stills.items():
        if study != "extended":
            continue
        for reference in e.cameras:
            for mm in (650, 1000):
                for order in ("", "reverse-"):
                    all_trials = list(trials(e, prefix=order, mm=mm, camera=reference))
                    for camera in e.cameras:
                        group = [t for t in all_trials if t.visit.profile == camera]
                        yield {
                            "engine": engine,
                            "reference_camera": reference,
                            "reference_mm": mm,
                            "visit_camera": camera,
                            "order": "reverse" if order else "forward",
                            "gallery": e.rosters[f"{order}{reference}-{mm}"],
                            **outcomes([t.query for t in group]),
                        }


def in_band(width, center, radius):
    return width is not None and abs(width - center) <= radius


def pixels(c):
    for engine, study in c.stills:
        if study != "bands":
            continue
        # The sweep distances do not overlap the original 0.5/1/1.5/2m points.
        group = [
            t
            for name in ("extended", "bands")
            for t in trials(c.stills[engine, name])
            if t.visit.profile == "fhd"
        ]
        for cap in (2000, 2650):
            chosen = [t for t in group if t.visit.mm <= cap]
            # FHD Android boxes can have a 2 px step after location on a
            # 960-wide plane. Include both neighbours of 93 separately.
            for center in (92, 93, 94, 132):
                for radius in (0, 3) if center in (93, 132) else (0,):
                    frames = [
                        f
                        for t in chosen
                        for f in t.frames
                        if in_band(f.width, center, radius)
                    ]
                    subset = [t for t in chosen if in_band(t.width, center, radius)]
                    yield {
                        "engine": engine,
                        "max_mm": cap,
                        "low_px": center - radius,
                        "high_px": center + radius,
                        "min_visit_mm": min((t.visit.mm for t in subset), default=None),
                        "max_visit_mm": max((t.visit.mm for t in subset), default=None),
                        **frame_counts(frames),
                        **outcomes([t.query for t in subset]),
                    }
