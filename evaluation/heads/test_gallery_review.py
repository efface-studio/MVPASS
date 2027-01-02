"""Disallow favorable summaries that omit a gallery, repeat, or decision arm."""

import unittest
from itertools import product

from gallery_review import (
    ARMS,
    ATTEMPTS,
    DISTANCES,
    METHODS,
    ORDERS,
    SIZE,
    STATUSES,
    expected_counts,
    validate,
)
from gallery_totals import summarize


def fixture():
    orders = []
    duplicates = []
    scans = []
    causes = []
    for arm, order, mm in product(ARMS, ORDERS, DISTANCES):
        src = f"{arm}-{order}-{mm}"
        names = ATTEMPTS if order == "ascending" else ATTEMPTS[::-1]
        if arm == "base":
            names = names[:-1]
        n = len(names)
        control = n if arm == "pool" else 0
        common = {"source": src, "members": names}
        orders.append(
            {
                **common,
                "count": str(n),
                "weak": str(n - control),
                "control": str(control),
                "strong": "0",
                "ambiguous": str(SIZE - n),
                "incomplete": "0",
            }
        )
        for duplicate in (True, False):
            for cohort, total in expected_counts(n, duplicate).items():
                if not total:
                    continue
                member = cohort in {"member", "same-clip", "other-distance"}
                status = "correct" if member else "rejected"
                counts = {
                    **common,
                    "cohort": cohort,
                    "total": str(total),
                    **{name: str(total if name == status else 0) for name in STATUSES},
                }
                if duplicate:
                    duplicates.append(counts)
                    continue
                for method in METHODS:
                    scans.append({**counts, "method": method})
                reason = "match" if member else "unknown"
                support = "1" if member else "0"
                causes.append(
                    {
                        "source": src,
                        "cohort": cohort,
                        "direct_cause": reason,
                        "region": reason,
                        "review": reason,
                        "pooled": support,
                        "single": support,
                        "total": str(total),
                        "minimum_peak_gap": "",
                        "minimum_majority_gap": "",
                        "peak_gap_above_0.05": "0",
                    }
                )
    return {
        "orders": orders,
        "scans": scans,
        "duplicates": duplicates,
        "causes": causes,
    }


class Gallery(unittest.TestCase):
    def test_filter_only_accepted_ids_and_split_external_from_held(self):
        data = list(summarize(fixture()))
        self.assertEqual(len(data), 9)
        base = next(r for r in data if r["arm"] == "base" and r["method"] == "review")
        self.assertEqual((base["admitted"], base["attempted"]), (56, 64))
        self.assertEqual(
            (base["members"], base["held"], base["external"]), (224, 32, 128)
        )
        self.assertEqual((base["same"], base["alternate"]), (56, 168))

    def test_one_missing_record_or_duplicate_stops_the_review(self):
        for key in ("orders", "scans", "duplicates", "causes"):
            data = fixture()
            row = data[key].pop()
            with self.assertRaises(ValueError):
                validate(data)
            data[key].extend((row, row))
            with self.assertRaises(ValueError):
                validate(data)

    def test_ambiguous_is_not_explicit_rejection_and_cannot_permit_review(self):
        data = fixture()
        first = data["causes"][0]
        first["direct_cause"] = "several-majorities"
        with self.assertRaises(ValueError):
            validate(data)
        first["review"] = "ambiguous"
        for scan in data["scans"][:3]:
            if scan["method"] != "region":
                scan["ambiguous"] = scan["correct"]
                scan["correct"] = "0"
        r = next(
            r
            for r in summarize(data)
            if r["arm"] == "front" and r["method"] == "review"
        )
        self.assertEqual((r["member_pending"], r["several_majorities"]), (32, 32))

    def test_nonmembers_cannot_be_correct_even_if_counts_balance(self):
        data = fixture()
        external = next(row for row in data["scans"] if row["cohort"] == "external")
        external["correct"] = external["rejected"]
        external["rejected"] = "0"
        with self.assertRaises(ValueError):
            validate(data)
