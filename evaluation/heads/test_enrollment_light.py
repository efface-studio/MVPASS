import unittest
from itertools import product

from enrollment_light import COUNTS, POSITIONS, RATES, SCENES, SIZE, validate
from fusion.admission_trace import DISTANCES


def inputs():
    rows = {"distances": [], "summary": [], "unfinished": []}
    for dataset, scene in product(RATES, SCENES):
        info = {"dataset": dataset, "scenario": scene, "mode": "C4c"}
        missed = int(dataset == "laps-fhd" and scene == "light-original")
        for key, amount in (("summary", 2 * SIZE), ("distances", SIZE)):
            for m in [None] if key == "summary" else DISTANCES[dataset]:
                values = dict.fromkeys(COUNTS, "0")
                loss = missed if m in (None, 650) else 0
                values.update(
                    attempts=str(amount),
                    registered=str(amount - loss),
                    unfinished=str(loss),
                )
                rows[key].append(
                    {
                        **info,
                        **values,
                        "mm": str(m),
                        "median_ms": "1000",
                        "p95_ms": "1800",
                    }
                )
        if missed:
            rows["unfinished"].append(
                {
                    **info,
                    "mm": "650",
                    "visit": "00000",
                    **dict.fromkeys(POSITIONS, "3"),
                    "up": "1",
                }
            )
    return rows


class EnrollmentLight(unittest.TestCase):
    def test_skipped_action_is_not_a_completion(self):
        rows, gaps = validate(inputs())
        self.assertEqual(gaps[0]["lacking"], "up")
        self.assertEqual(sum(x["meets_95"] for x in rows if not x["control"]), 29)
        self.assertEqual(sum(x["registered"] for x in rows if not x["control"]), 239)
        self.assertTrue(all(x["meets_95"] is None for x in rows if x["control"]))

    def test_missing_cohort_or_duplicate_row(self):
        for problem in ("missing", "duplicate"):
            rows = inputs()
            if problem == "missing":
                rows["distances"].pop()
            else:
                rows["summary"].append(rows["summary"][0])
            with self.assertRaises(ValueError):
                validate(rows)

    def test_nonmatching_counts_and_unsupported_camera_times(self):
        for group, field, bad in [
            ("distances", "registered", "8"),
            ("distances", "p95_ms", "8000"),
            ("summary", "registered", "17"),
            ("unfinished", "mm", "1000"),
            ("unfinished", "up", "3"),
            ("unfinished", "left", "-1"),
        ]:
            data = inputs()
            data[group][0][field] = bad
            with self.assertRaises(ValueError, msg=field):
                validate(data)
