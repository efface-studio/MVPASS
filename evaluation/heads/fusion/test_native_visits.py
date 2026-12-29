import unittest

from native_visits import inspect_steps


class NativeVisitTests(unittest.TestCase):
    def test_a_flat_surface_breaks_the_run_of_qualified_evidence(self):
        support = ["relief|raw=subtle"] * 3
        mixed = [*support, "flat|raw=flat", *support[:2]]
        with self.assertRaisesRegex(ValueError, "three depth"):
            inspect_steps(mixed, True)
        self.assertEqual(inspect_steps(mixed, False)["flat"], 1)
        self.assertEqual(inspect_steps([*mixed, support[2]], True)["subtle"], 6)

    def test_reject_data_cannot_be_promoted(self):
        for label in ("flat", "sparse", "format"):
            for presented in ("relief", "subtle"):
                with self.assertRaisesRegex(ValueError, "rejection changed"):
                    inspect_steps([f"{presented}|raw={label}"], False)
            self.assertEqual(inspect_steps([f"-|raw={label}"], False)[label], 1)
        with self.assertRaisesRegex(ValueError, "missing scan"):
            inspect_steps(["flat"], False)
