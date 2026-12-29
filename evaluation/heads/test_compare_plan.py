"""Guard the provenance boundary between candidates and extra controls."""

import unittest

from compare_plan import Candidate


class PlanTests(unittest.TestCase):
    def test_requires_supported_platform_and_complete_study_names(self):
        prefix = ("an", "v1", "abc1234")
        for studies in ((), ("unknown",), ("core", "core"), ("holdout",)):
            with self.assertRaises(ValueError):
                Candidate(*prefix, studies)
        for version in ("original", "v0", "../", "current", "v2/.."):
            with self.assertRaises(ValueError):
                Candidate("ap", version, "abc1234", ("core",))
        with self.assertRaises(ValueError):
            Candidate(*prefix, ("core",), ("ap-pairs",))
        with self.assertRaises(ValueError):
            Candidate("ap", "v1", "unknown", ("core",))

    def test_locked_evaluation_is_never_a_full_candidate(self):
        c = Candidate("ap", "locked", "abc1234", (), ("ap-pairs",))
        self.assertEqual(c.studies, ())
        for studies, sessions in (
            (("core",), ("ap-pairs",)),
            ((), ("ap-rgb",)),
            ((), ()),
        ):
            with self.assertRaises(ValueError):
                Candidate("ap", "locked", "abc1234", studies, sessions)
