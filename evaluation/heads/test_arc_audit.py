import unittest
from types import SimpleNamespace

from arc_audit import compare, summary
from arc_log import stage_row, swap_row
from decision import Query
from protocol import probe


def case(who, reason, winner="-", scene="yaw-left"):
    v = probe("hd", who, 2000, scene)
    return Query(v, "hd-650", "AC", reason, winner, ())


class EnrollmentLogTests(unittest.TestCase):
    def test_every_subset_is_counted(self):
        for who, other in [("A", "B"), ("H", "I")]:
            row = ["X", "hd-1000", who, other, "0", "31", str((1 << 30) + 1)]
            key, (count, mask) = swap_row(row)
            self.assertEqual((count, mask.bit_count()), (31, 2))
            self.assertEqual(key, ("hd-1000", who, other, "0"))
            for bad in ("-1", str(1 << 31)):
                with self.assertRaises(ValueError):
                    swap_row(row[:-1] + [bad])
            for bad in (
                row[:3] + [who] + row[4:],
                row[:5] + ["3", "0"],
                row[:5] + ["0", "1"],
            ):
                with self.assertRaises(ValueError):
                    swap_row(bad)

    def test_unfinished_input_cannot_be_confirmed(self):
        row = ["E", "fhd-650", "C", "5", "4", "incomplete"]
        self.assertEqual(stage_row(row)[1], (5, 4, "incomplete"))
        with self.assertRaises(ValueError):
            stage_row(row[:-1] + ["confirmed"])
        with self.assertRaises(ValueError):
            stage_row(row[:4] + ["5", "incomplete"])

    def test_report_keeps_non_decisions_in_the_denominator(self):
        items = [
            case("A", "match", "A"),
            case("C", "unknown"),
            case("B", "unknown"),
            case("E", "unknown"),
            case("J", "changed"),
            case("F", "ambiguous"),
            case("A", "incomplete"),
        ]
        result = summary(items)
        self.assertEqual(
            (result["correct"], result["unsafe"], result["trials"]), (3, 0, 7)
        )
        self.assertEqual(result["decisions"]["member/miss"], 1)
        self.assertEqual(result["decisions"]["outside/reject"], 1)
        self.assertEqual(result["decisions"]["new/reject"], 1)

    def test_an_unknown_another_member_and_a_tie_never_count_as_hits(self):
        bad = [
            case("A", "match", "C"),
            case("K", "match", "A"),
            case("F", "match", "C", "tie-left"),
        ]
        self.assertEqual(summary(bad)["unsafe"], 3)
        self.assertEqual(
            summary([case("A", "incomplete", scene="tie-left")])["correct"], 0
        )

    def test_repeat_must_include_every_decision_and_route(self):
        def record():
            replay = SimpleNamespace(
                queries={"one": "unknown"}, registrations={}, rosters={}
            )
            return SimpleNamespace(
                registrations={}, swaps={}, paths={}, candidate=replay, direct=replay
            )

        left, right = record(), record()
        compare(left, right)
        right.paths["a"] = 1
        with self.assertRaises(ValueError):
            compare(left, right)
        right = record()
        right.direct.queries["one"] = "match"
        with self.assertRaises(ValueError):
            compare(left, right)
