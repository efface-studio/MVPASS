import unittest

from front_intervals import window


class FrontIntervalTests(unittest.TestCase):
    def test_rejects_missing_observations_and_progress_regression(self):
        self.assertEqual(window([], False), "incomplete")
        self.assertEqual(window([167, 267], False), "incomplete")
        self.assertEqual(window([167, 267, 367], True), "interrupted")

    def test_both_gaps_must_meet_the_existing_timing_rule(self):
        self.assertEqual(window([100, 650, 1200], False), "continuous")
        self.assertEqual(window([100, 651, 751], False), "discontinuous")
        self.assertEqual(window([100, 200, 751], False), "discontinuous")
        self.assertEqual(window([100, 100, 300], False), "discontinuous")
        self.assertEqual(window([100, 200, 199], False), "discontinuous")
