from unittest import TestCase

import numpy as np

from optical_overlap import Exposure, contrasts, pixels
from protocol import probe


class ContrastTests(TestCase):
    def test_same_geometry_and_still_images(self):
        a = pixels(np.full((120, 100), 20, dtype=np.float32))
        b = pixels(np.full((72, 66), 30, dtype=np.float32))
        stats = contrasts({"x": [a] * 3, "y": [b] * 3})
        self.assertEqual(stats["within_pairs"], 6)
        self.assertEqual(stats["between_pairs"], 3)
        self.assertEqual(stats["between_min"], 10)
        self.assertEqual(stats["within_noise"], 0)
        self.assertEqual(contrasts({"x": [a] * 3, "y": [a] * 3})["same_pixels"], 3)
        self.assertEqual(contrasts({"x": [a, b, a], "y": [b, a, b]})["within_noise"], 3)

    def test_duplicate_or_missing_observations(self):
        unit = Exposure()
        v = probe("fhd", "A", 1100, "test")
        data = np.zeros((40, 40), dtype=np.float32)
        unit.sample(v, 0, data)
        with self.assertRaises(ValueError):
            list(unit.summary())
        with self.assertRaises(ValueError):
            unit.sample(v, 0, data)
        with self.assertRaises(ValueError):
            contrasts({})
