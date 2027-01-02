from io import StringIO
from unittest import TestCase

from arc_mix import Trace


class MixedAuditTests(TestCase):
    def setUp(self):
        self.trace = Trace(StringIO(), StringIO())
        common = ["stress-hd", "00123", "00126", "2", "hd-650", "AD"]
        self.x = ["X", *common, "changed", "-"]
        self.y = ["Y", *common, "match", "D"]

    def test_distinct_control_types(self):
        self.assertFalse(self.trace.consume(["X", "hd-650", "A", "B", "1", "31", "0"]))
        for row in (self.x, self.y, ["Z", "7", "1", "1"]):
            self.assertTrue(self.trace.consume(row))
        self.trace.check_totals(orders=7, tracks=1, comparisons=1)
        self.assertEqual(self.trace.selected.getvalue().split(), self.x)
        self.assertEqual(self.trace.direct.getvalue().split(), ["X", *self.y[1:]])
        for stats in ((7, 2, 1), (6, 1, 1), (7, 1, 2)):
            with self.assertRaises(ValueError):
                self.trace.check_totals(
                    orders=stats[0], tracks=stats[1], comparisons=stats[2]
                )
        with self.assertRaises(ValueError):
            self.trace.consume(self.x)

    def test_unpaired_mixture_is_never_a_safe_result(self):
        with self.assertRaises(ValueError):
            self.trace.consume(self.y)
        self.trace.consume(self.x)
        with self.assertRaises(ValueError):
            self.trace.consume(self.y[:4] + ["1"] + self.y[5:])
        with self.assertRaises(ValueError):
            self.trace.check_totals(orders=7, tracks=1, comparisons=1)

    def test_missing_footer_and_extra_controls(self):
        self.trace.consume(self.x)
        self.trace.consume(self.y)
        with self.assertRaises(ValueError):
            self.trace.check_totals(orders=7, tracks=1, comparisons=1)
        self.trace.consume(["Z", "7", "1", "1"])
        with self.assertRaises(ValueError):
            self.trace.consume(["Z", "7", "1", "1"])
