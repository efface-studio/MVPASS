"""Replay schedule and gallery provenance independent of trial percentages."""

from hashlib import sha256
from itertools import groupby

from camera import CAMERAS
from observations import check

INPUTS = ("hd", "fhd", "upright", "wide", "five", "fast")


def fingerprint(rows):
    h = sha256()
    for row in rows:
        line = "\t".join(str(item) for item in row) + "\n"
        h.update(line.encode("ascii"))
    return h.hexdigest()


def input_hash(study, digests, order):
    return fingerprint((f"{study}-{cam}", digests[f"{study}-{cam}"]) for cam in order)


def sequence(e, role):
    return [
        (ds, f"{visit}_{i:04}")
        for (ds, visit), v in e.plan.items()
        if v.mode == role
        for i in range(len(v.frames))
    ]


def exposure_order(e, repeat):
    """Both passes preserve enrollment order, pose order and the three timestamps."""
    check(set(e.cameras) == set(INPUTS) == set(CAMERAS), "unexpected sensor list")
    order = tuple(reversed(INPUTS)) if repeat else INPUTS
    expected = []
    for role in ("reference", "probe"):
        frames = sequence(e, role)
        for cam in order:
            expected.extend(pair for pair in frames if pair[0] == f"{e.study}-{cam}")
    check(list(e.frames) == expected, "frame order differs from the locked pass")
    enrollments = [
        (ds, key)
        for cam in order
        for (ds, key), visit in e.plan.items()
        if visit.mode == "reference" and ds == f"{e.study}-{cam}"
    ]
    check(
        list(e.registrations) == enrollments, "unexpected order of enrollment attempts"
    )
    queues = [(ds, key) for (ds, key), _ in groupby(e.queries, key=lambda k: k[:2])]
    scheduled = [
        (ds, key)
        for cam in order
        for (ds, key), v in e.plan.items()
        if v.mode == "probe" and ds == f"{e.study}-{cam}"
    ]
    check(queues == scheduled, "unexpected order of visit decisions")
    return order


def certificate(e, digests, repeat, expected):
    order = exposure_order(e, repeat)
    actual = input_hash(e.study, digests, order)
    check(actual == expected, "input fingerprint mismatch")
    registrations = [
        (ds, key, e.plan[ds, key].subject, *r)
        for (ds, key), r in e.registrations.items()
    ]
    decisions = [
        (*key, q.ids, q.reason, q.winner) for key, q in sorted(e.queries.items())
    ]
    return {
        "repeat": int(repeat),
        "camera_order": ",".join(order),
        "input_order_sha256": actual,
        "frame_order_sha256": fingerprint(e.frames.keys()),
        "registration_order_sha256": fingerprint(registrations),
        "registrations_sha256": fingerprint(sorted(registrations)),
        "rosters_sha256": fingerprint(sorted(e.rosters.items())),
        "decision_order_sha256": fingerprint(e.queries.keys()),
        "verdicts_sha256": fingerprint(decisions),
    }
