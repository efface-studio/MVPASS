"""Guard the provenance boundary between candidates and extra controls."""

import unittest

from compare_plan import Candidate


class PlanTests(unittest.TestCase):
    def test_supplementary_registration_count_run_requires_its_own_revision(self):
        with self.assertRaises(ValueError):
            Candidate("ap", "v3", "abc1234", ("core",), scale_commit="invalid")
        with self.assertRaises(ValueError):
            Candidate(
                "ap", "locked", "abc1234", (), ("ap-pairs",), scale_commit="acde124"
            )
        with self.assertRaises(ValueError):
            Candidate("ap", "v3", "abc1234", ("core", "scale"))

    def test_only_explicit_partial_runs_can_lack_core(self):
        args = ("an", "v2", "abc1234")
        c = Candidate(*args, ("blind", "extended"), partial=True)
        self.assertNotIn("core", c.studies)
        for studies, partial in (
            (("blind",), False),
            (("blind",), "true"),
            (("core", "blind"), True),
            (("extended",), True),
        ):
            with self.assertRaises(ValueError):
                Candidate(*args, studies, partial=partial)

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
