"""Guard order and ownership labels in the downloadable text summary."""

import unittest

from compare_proof import HASHES, blocked, document, passed, source_reference


class ProofTests(unittest.TestCase):
    def test_selection_bias_and_ties_are_visible_even_without_passing_trials(self):
        row = {
            "engine": "an",
            "subset": "met_both",
            "included": 0,
            "available": 8,
            "eligible": 0,
            "hits": 0,
            "members": 0,
            "correct": 0,
            "nonmembers": 0,
            "explicit_unknown": 0,
            "ties": 0,
            "blocked": 0,
        }
        proof = document({"versions": [], "target_subsets": [row]}, {})
        self.assertIn("선택 편향", proof)
        self.assertIn("거리 동률", proof)
        self.assertIn("0/8 | 미검증 | 미검증 | 미검증", proof)

    def test_repeated_gallery_diagnostic_is_not_the_primary_visit(self):
        row = {
            "engine": "an",
            "version": "v4",
            "study": "scale",
            "repeat": 1,
            "direct": 1,
        }
        self.assertEqual(
            source_reference(row),
            ("android/v4/repeat/an-scale-direct.tsv", "v4/repeat/an-scale-direct.tsv"),
        )

    def test_empty_cohorts_and_unrun_branches_are_not_success(self):
        self.assertEqual(passed([1, 0, None]), "1 / 2 (미검증 1)")
        self.assertEqual(passed([None]), "미검증")
        self.assertEqual(blocked([]), "미검증")
        self.assertEqual(blocked([{"total": 0, "blocked": 0}]), "미검증")

    def test_logs_and_all_hashes_appear_in_separate_roles(self):
        originals = {
            "engine": "ap",
            "version": "original",
            "study": "fourth",
            "direct": 0,
            "repeat": 0,
        }
        first = {**originals, "version": "v4"}
        repeat = {**first, "repeat": 1}
        direct = {**repeat, "direct": 1}
        rows = [originals, first, repeat, direct]
        digests = {}
        for i, row in enumerate(rows):
            row["camera_order"] = "hd,fhd" if not row["repeat"] else "fhd,hd"
            row.update({k: f"{i * 32 + j:064x}" for j, k in enumerate(HASHES)})
            digests[source_reference(row)[1]] = f"{i + 1024:064x}"
        self.assertEqual(len(digests), 4)
        self.assertEqual(
            source_reference(originals),
            ("apple/ap-fourth-before.tsv", "original/ap-fourth-before.tsv"),
        )
        self.assertEqual(
            source_reference(direct),
            ("apple/v4/repeat/ap-fourth-direct.tsv", "v4/repeat/ap-fourth-direct.tsv"),
        )
        doc = document({"versions": [first], "orders": rows}, digests)
        for row in rows:
            path, key = source_reference(row)
            self.assertIn(path, doc)
            self.assertEqual(doc.count(digests[key]), 1)
            for name in HASHES:
                self.assertEqual(doc.count(row[name]), 1)
        with self.assertRaises(ValueError):
            source_reference({**originals, "direct": 1})
        with self.assertRaises(KeyError):
            document({"versions": [], "orders": [direct]}, {})

    def test_changes_in_other_versions_do_not_hide_wrong_selections(self):
        a = {"engine": "an", "version": "v3"}
        b = {"engine": "an", "version": "v4"}
        summary = document(
            {
                "versions": [b],
                "security": [
                    {**a, "total": 501, "blocked": 78},
                    {**b, "total": 502, "blocked": 1},
                ],
                "motion": [{**b, "total": 400, "blocked": 0}],
                "mixed_summary": [{**b, "total": 705, "blocked": 3}],
                "cells": [{**b, "after_meets_95": 1}],
                "fresh_cells": [{**b, "meets_95": 0}],
            },
            {},
        )
        self.assertIn("| 1 / 2 | 1 / 502 | 미검증 | 3 / 705 | 0 / 400 |", summary)
        self.assertNotIn("78 / 501", summary)
