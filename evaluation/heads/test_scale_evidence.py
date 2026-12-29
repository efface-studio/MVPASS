"""Exercise the boundary between accepted registration and a score-only pool."""

from unittest import TestCase

from scale import CANDIDATES, SENSORS, SIZES, scale
from scale_evidence import expected, order


class ScaleEvidenceTests(TestCase):
    def test_forward_and_reverse_use_identical_enrollment_inputs(self):
        for sensor in SENSORS:
            rows = list(scale(sensor))
            self.assertEqual(
                "".join(x.subject for x in rows if x.mode == "reference"), CANDIDATES
            )
            self.assertEqual(len([x for x in rows if x.mode == "probe"]), 18 * 4)
        for size in SIZES:
            self.assertEqual(order("seq", size), order("pool", size))
            self.assertEqual(order("rev", size), order("back", size))
            self.assertEqual(order("seq", size)[0], "D")
            self.assertEqual(order("rev", size)[0], "O")

    def test_diagnostic_group_does_not_add_unusable_images(self):
        eligible = set("AD")
        collisions = {("A", "D")}
        self.assertEqual(expected("seq", "DAB", eligible, collisions), "D")
        self.assertEqual(expected("pool", "DAB", eligible, collisions), "DA")
        self.assertEqual(expected("back", "OQ", eligible, collisions), "-")
        with self.assertRaises(ValueError):
            expected("rev", "DAB", eligible, collisions)
        with self.assertRaises(ValueError):
            order("pool", 4)
