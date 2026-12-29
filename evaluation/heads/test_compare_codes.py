"""No protocol slot may be confused with an identity from an earlier trial."""

import unittest

from compare_codes import renamed, separate


class PublicLabelTests(unittest.TestCase):
    def test_annotations_sources_winners_and_label_sequences(self):
        names = {"A": "Z101", "B": "Z102"}
        table = {
            "observations": [
                {"study": "legacy", "subject": "B"},
                {
                    "study": "batch",
                    "subject": "A",
                    "reference": "B",
                    "selected": None,
                    "winner": "-",
                    "source": "single-A-wide-650",
                    "roster": "BA",
                    "after_gallery": "A",
                    "first_ids": "-",
                    "repeat_winner": "B",
                    "candidate_selected": "A",
                    "condition": "B",
                },
            ]
        }
        separate(table, "batch", names)
        prior, latest = table["observations"]
        self.assertEqual(prior["subject"], "B")
        self.assertEqual(latest["subject"], "Z101")
        self.assertEqual(latest["reference"], "Z102")
        self.assertEqual(latest["source"], "single-Z101-wide-650")
        self.assertEqual(latest["roster"], "Z102·Z101")
        self.assertEqual(latest["after_gallery"], "Z101")
        self.assertEqual(latest["repeat_winner"], "Z102")
        self.assertEqual(latest["candidate_selected"], "Z101")
        self.assertEqual(latest["first_ids"], "-")
        self.assertEqual(latest["condition"], "B")
        self.assertIsNone(latest["selected"])
        self.assertEqual(latest["winner"], "-")

    def test_incomplete_or_ambiguous_mapping_cannot_be_published(self):
        for labels in ({"A": "=1"}, {"A": "A"}, {"A": "X001", "B": "X001"}):
            with self.assertRaises(ValueError):
                separate({}, "batch", labels)
        with self.assertRaises(KeyError):
            renamed({"reference": "B"}, {"A": "X001"})
