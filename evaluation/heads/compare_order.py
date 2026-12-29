"""Replay schedule and gallery provenance independent of trial percentages."""

from hashlib import sha256
from itertools import groupby

from camera import CAMERAS
from observations import check
from scale import SENSORS

INPUTS = ("hd", "fhd", "upright", "wide", "five", "fast")

# Both public core runs used the same camera sequence. Keep the visits fixed.
CORE_ORDER = ("fast", "fhd", "five", "hd", "upright", "wide")
CORE_PROOF = (
    "c03587a9a184cdf76825ff69078a84cd5cad6f03938cbcb72d5ef250d3e59180",
    "94e2d58436b20ee9ae462071f2d5141b63851003d2177b2f9cdcc0f5aa0ab77c",
)

# Input-only fingerprints, created before either team sees the reserved visits.
RESERVES = {
    "fourth": (
        "a38819924b8fa44ca92bcfe03055d0ae6de9ee2c9f6b81500c03044376c8d1d7",
        "98189bf1ff813d1f82841d5c4d16545a33130b968eb9856ac29d29e6c7e8cd07",
    ),
    "fifth": (
        "f83f21c98de6b94e31ecbb6e26328adfa3ef6ad951dca4993be2d0474d9e7904",
        "b1ae82f2f6040899204d888ed3a460e04f2007f4b38b76a5dd30e5e8a830595d",
    ),
}

# These are disclosed inputs, not additional holdouts. Both platforms use
# the same photographs but their original command lines ordered them differently.
SCALE_INPUTS = {
    ("hd", "fhd", "wide"): (
        "47131289a81d000bb5195576abff981f8cf5a624dde0a220d8485e2b875dae97",
        "04def087d7d2d2a2e48ca53cf87b8814c63209c1b828e2121daa93fd171371d8",
    ),
    ("fhd", "hd", "wide"): (
        "2f7f1a5fec6e1b680db6e85a817db629cf989e51afd5e68bf57e83ed94618341",
        "099b91a55c50c3aa2e006ca2003f16f2ee923bda642d7e26efe82168f719ed07",
    ),
}


def fingerprint(rows):
    h = sha256()
    for row in rows:
        line = "\t".join(str(item) for item in row) + "\n"
        h.update(line.encode("ascii"))
    return h.hexdigest()


def input_hash(study, digests, order):
    return fingerprint((f"{study}-{cam}", digests[f"{study}-{cam}"]) for cam in order)


def confirm_input(study, digests):
    if study not in RESERVES:
        return
    for repeat, order in enumerate([INPUTS, tuple(reversed(INPUTS))]):
        check(
            input_hash(study, digests, order) == RESERVES[study][repeat],
            "unregistered input",
        )


def record_order(report, scope, evidence, *, direct=False, repeat=False):
    study = scope["study"]
    key = {
        "engine": scope["engine"],
        "version": scope["version"],
        "study": study,
        "direct": int(direct),
    }
    if study == "scale":
        # Always use the candidate's first pass, even for its direct control.
        if repeat or direct:
            previous = [
                item
                for item in report.rows["orders"]
                if item["engine"] == key["engine"]
                and item["version"] == key["version"]
                and item["study"] == study
                and not item["repeat"]
                and not item["direct"]
            ]
            check(len(previous) == 1, "original gallery pass missing")
            first = tuple(previous[0]["camera_order"].split(","))
        else:
            first = tuple(dict.fromkeys(ds.split("-")[-1] for ds, _ in evidence.frames))
        check(first in SCALE_INPUTS, "invalid gallery order")
        reserved = SCALE_INPUTS[first]
    elif study == "core":
        check(scope["engine"] in ("ap", "an"), "unexpected core recheck platform")
        first, reserved = CORE_ORDER, CORE_PROOF
    elif study in RESERVES:
        first = INPUTS
        reserved = RESERVES[study]
    else:
        return
    proof = certificate(
        evidence, report.inputs.digests, repeat, reserved[int(repeat)], initial=first
    )
    report.append("orders", key, [proof])


def sequence(e, role):
    return [
        (ds, f"{visit}_{i:04}")
        for (ds, visit), v in e.plan.items()
        if v.mode == role
        for i in range(len(v.frames))
    ]


def exposure_order(e, repeat, *, initial=INPUTS):
    """Both passes preserve enrollment order, pose order and the three timestamps."""
    if e.study == "scale":
        check(
            initial in SCALE_INPUTS and set(e.cameras) == set(initial) == set(SENSORS),
            "invalid scale sensors",
        )
    elif e.study == "core":
        check(
            (not repeat or initial == CORE_ORDER)
            and len(initial) == len(CAMERAS)
            and set(initial) == set(CAMERAS) == set(e.cameras),
            "invalid core study sequence",
        )
    else:
        check(
            initial == INPUTS and set(e.cameras) == set(INPUTS) == set(CAMERAS),
            "unexpected sensor list",
        )
    order = tuple(reversed(initial)) if repeat else initial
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


def certificate(e, digests, repeat, expected, *, initial=INPUTS):
    order = exposure_order(e, repeat, initial=initial)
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
