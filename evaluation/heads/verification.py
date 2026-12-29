"""1:1 diagnostic only. Never replace a 3-frame identity vote with these scores."""

from collections import Counter
from itertools import groupby

from metrics import compare

from observations import check

# Existing development reference at capture time. Logged scores have five
# decimal places. No test score is used to select a new operating point.
REFERENCE = 0.363


def comparisons(e, mm=650):
    check(e.study == "extended", "use the extended experiment")
    for (ds, key, src), q in e.queries.items():
        if not src.startswith("single-"):
            continue
        _, subject, profile, distance = src.split("-")
        if profile != q.visit.profile or int(distance) != mm:
            continue
        check(q.ids == subject, "wrong single gallery")
        yield q, subject == q.visit.subject


def diagnostics(pairs):
    measured = []
    totals = Counter()
    for q, same in pairs:
        totals[same] += 1
        if q.scores:
            measured.append((q.scores[0], same))
    stats = compare(measured, REFERENCE)
    wrong = stats["fmr"]
    missed = stats["fnmr"]
    result = {
        "genuine_probes": totals[True],
        "genuine_measured": missed["n"],
        "other_probes": totals[False],
        "other_measured": wrong["n"],
        "other_above": wrong["events"],
        "genuine_below": missed["events"],
        "reference": REFERENCE,
        "ties_at_reference": sum(v == REFERENCE for v, _ in measured),
        "fmr": wrong["rate"],
        "fnmr": missed["rate"],
        "tar": stats["tar"]["rate"],
        "eer": stats["eer_interpolated"],
    }
    return result, measured


def roc(samples):
    # All ties enter the curve at once. First point rejects every score.
    positive = sum(truth for _, truth in samples)
    negative = len(samples) - positive
    check(min(positive, negative) > 0, "both classes required")
    tp = fp = 0
    yield {"score_ge": None, "fmr": 0.0, "tar": 0.0}
    for score, ties in groupby(sorted(samples, reverse=True), key=lambda item: item[0]):
        for _, truth in ties:
            tp += int(truth)
            fp += int(not truth)
        yield {"score_ge": score, "fmr": fp / negative, "tar": tp / positive}
