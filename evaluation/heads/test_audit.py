"""Small counterexamples for the archived registration and score comparisons."""

import tempfile
import unittest
from collections import Counter
from dataclasses import replace
from itertools import combinations, permutations
from pathlib import Path
from types import SimpleNamespace

from arrangements import arrangements
from associations import members
from decision import Query
from distributions import describe
from export_audit import export, verified_logs
from protocol import probe
from registries import greedy


class OrderTests(unittest.TestCase):
    def test_each_graph_on_four_people(self):
        ids = "ABCD"
        edges = list(combinations(ids, 2))
        for mask in range(1 << len(edges)):
            blocked = {edge for i, edge in enumerate(edges) if mask & (1 << i)}
            expected = Counter(
                "".join(sorted(greedy(order, blocked))) for order in permutations(ids)
            )
            self.assertEqual(arrangements(ids, blocked), expected)

    def test_disallow_bad_inputs(self):
        for ids, blocked in (
            ("", set()),
            ("AAB", set()),
            ("ABCDEFGHI", set()),
            ("AB", {("B", "C")}),
        ):
            with self.assertRaises(ValueError):
                arrangements(ids, blocked)


class VoteTests(unittest.TestCase):
    def setUp(self):
        self.q = Query(
            probe("hd", "E", 500, "front"), "hd-650", "AC", "match", "A", (0.8, 0.1)
        )
        self.a = replace(self.q, source="single-A-hd-650", ids="A", scores=(0.8,))
        self.c = replace(
            self.q,
            source="single-C-hd-650",
            ids="C",
            reason="unknown",
            winner="-",
            scores=(0.1,),
        )
        self.key = ("dataset", "00001")
        self.e = SimpleNamespace(
            queries={(*self.key, q.source): q for q in (self.a, self.c)}
        )

    def test_consistent_vote_requires_corresponding_single(self):
        self.assertEqual(members(self.e, self.key, self.q.source, self.q), ["A"])
        for q in (replace(self.q, scores=(0.1, 0.8)), replace(self.q, winner="C")):
            with self.assertRaises(ValueError):
                members(self.e, self.key, q.source, q)

    def test_ambiguous_is_not_a_match(self):
        high = replace(self.a, reason="ambiguous", winner="-")
        missed = replace(high, reason="incomplete", scores=())
        result = describe([high, self.a, self.c, missed])
        self.assertEqual((result["measured"], result["incomplete"]), (3, 1))
        self.assertEqual((result["score_ge_reference"], result["matches"]), (2, 1))
        self.assertEqual(describe([missed])["median"], None)


class RecordTests(unittest.TestCase):
    def test_changed_replay_and_existing_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "raw").mkdir()
            (root / "raw/ap-extended.tsv").write_text("bad")
            (root / "checksums.csv").write_text("record,sha256\nap-extended.tsv,nope\n")
            with self.assertRaisesRegex(ValueError, "changed replay"):
                verified_logs(root)
            with self.assertRaises(FileExistsError):
                export(root, root)
