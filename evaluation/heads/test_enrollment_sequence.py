"""The virtual gallery must not be counted as actual service writes."""

from unittest import TestCase

from enrollment_sequence import (
    COUNTS,
    DISTANCES,
    MEMBERS,
    NEGATIVE,
    ROLES,
    SERIES,
    SIZE,
    TOTALS,
    comparison,
    verify_inputs,
)


def trial():
    old = {"distances": []}
    new = {"outcomes": [], "first-change": []}
    for group in SERIES:
        for mm in DISTANCES[group]:
            start = {"dataset": group, "mm": str(mm)}
            for role in (*ROLES, *NEGATIVE):
                amount = SIZE * (SIZE - 1) if role == "other" else SIZE
                before = dict.fromkeys(COUNTS, "0")
                after = dict.fromkeys(TOTALS, "0")
                before["attempts"] = after["attempts"] = str(amount)
                after["frames"] = str(8 * amount)
                after["detected_frames"] = str(8 * amount)
                after["detected_attempts"] = str(amount)
                after["completed_capture"] = (
                    str(amount) if role not in NEGATIVE else "0"
                )
                if role in NEGATIVE:
                    before["unfinished"] = after["unfinished"] = str(amount)
                elif role in MEMBERS:
                    before["enrolled"] = after["duplicate_blocked"] = str(amount)
                else:
                    before["registered"] = after["eligible_new"] = str(amount)
                    if role == "other":
                        new["first-change"].append(
                            {
                                **start,
                                "original": "registered",
                                "first_divergence": "none",
                                "isolated_peak": "below",
                                "attempts": str(amount),
                            }
                        )
                new["outcomes"].append({**start, "role": role, **after})
                old["distances"].append(
                    {**start, "mode": "C4c", "scenario": role, **before}
                )
    return old, new


class TestEnrollmentSequence(TestCase):
    def test_duplicate_misses_are_safety_failures(self):
        old, new = trial()
        r = next(x for x in new["outcomes"] if x["role"] == "repeat")
        r.update(duplicate_blocked=str(SIZE - 1), duplicate_missed="1")
        all_rows = comparison(old, new)
        self.assertEqual(sum(x["unsafe"] for x in all_rows), 1)
        self.assertEqual(sum(x["duplicate_blocked"] for x in all_rows), 8 * SIZE - 1)
        self.assertTrue(
            all(x["unfinished"] == SIZE for x in all_rows if x["role"] in NEGATIVE)
        )

    def test_missing_row_wrong_role_or_changed_progress_counts_fail(self):
        for edit in ("missing", "role", "changed", "excess"):
            old, new = trial()
            if edit == "missing":
                new["outcomes"].pop()
            elif edit == "role":
                new["outcomes"][0]["role"] = "repeat"
            elif edit == "changed":
                new["first-change"][0]["attempts"] = "2"
            else:
                new["outcomes"][0]["detected_frames"] = "9999"
            with self.assertRaises(ValueError):
                comparison(old, new)

    def test_writing_a_new_summary_for_the_same_capture_is_not_a_replay(self):
        source = {
            name: name
            for name in (
                "trace/near/diagnostic.tsv",
                "trace/far/diagnostic.tsv",
                "far-fhd",
                "laps-fhd",
                "far-fhd/frames.tsv",
                "laps-fhd/frames.tsv",
                "far-fhd/clips.tsv",
            )
        }
        target = {k: v for k, v in source.items() if not k.startswith("trace/")}
        for item in ("near", "far"):
            target["baseline/" + item] = "trace/" + item + "/diagnostic.tsv"
            target["trace/" + item] = "new-" + item
        target["runner/deferred"] = "bench"
        verify_inputs(source, target)
        target["trace/far"] = source["trace/far/diagnostic.tsv"]
        with self.assertRaises(ValueError):
            verify_inputs(source, target)
