"""Checks of metric units and the intersection of synthetic face regions."""

import unittest

import numpy as np

from identity_split import digest, rms_mm


class IdentityTests(unittest.TestCase):
    def test_uses_common_vertices_and_converts_metres_to_mm(self):
        left = np.zeros((330, 3))
        right = np.full_like(left, 7)
        a, b = np.arange(len(left)) < 300, np.arange(len(left)) >= 36
        right[a & b] = [0, 0.003, 0.004]
        self.assertAlmostEqual(rms_mm((left, a), (right, b)), 5)
        self.assertAlmostEqual(rms_mm((right, b), (left, a)), 5)
        with self.assertRaises(ValueError):
            rms_mm((left, a), (right, np.logical_not(a)))

    def test_storage_layout_alone_does_not_create_new_identity(self):
        grid = np.arange(36).reshape(6, 6)
        self.assertEqual(digest(grid), digest(np.array(grid, order="F")))
        self.assertNotEqual(digest(grid), digest(grid.T))
