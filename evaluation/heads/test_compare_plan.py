"""Guard the provenance boundary between candidates and extra controls."""

import tempfile
import unittest
from pathlib import Path

from compare_phone import PhoneReplay
from compare_plan import Candidate, Inputs, verify_release_order
from make_comparison import load_manifest, save_manifest


class PlanTests(unittest.TestCase):
    def test_core_mixture_replay_must_have_a_full_comparison(self):
        common = ("ap", "v4", "abcdef7", ("core",))
        for mixed, repeat in (((), ("core",)), (("core",), ())):
            with self.assertRaises(ValueError):
                Candidate(
                    *common,
                    direct=True,
                    mixed=mixed,
                    repeats=repeat,
                    repeat_core_mixed=True,
                )
        case = Candidate(
            *common,
            direct=True,
            mixed=("core",),
            repeats=("core",),
            repeat_core_mixed=True,
        )
        with tempfile.TemporaryDirectory() as folder:
            save_manifest(Path(folder) / "case.json", [case])

    def test_core_replay_requires_a_control_and_does_not_count_as_holdout(self):
        for engine, direct, reserved in (
            ("ap", False, ()),
            ("ap", True, ("core",)),
            ("an", False, ()),
            ("an", True, ("core",)),
        ):
            with self.assertRaises(ValueError):
                Candidate(
                    engine,
                    "v4",
                    "abcdef7",
                    ("core",),
                    direct=direct,
                    repeats=("core",),
                    independent=reserved,
                )
        for engine in ("ap", "an"):
            self.check_repeated_files(engine)

    def check_repeated_files(self, engine):
        trial = Candidate(
            engine, "v4", "abcdef7", ("core",), direct=True, repeats=("core",)
        )
        self.assertFalse(trial.independent)
        with tempfile.TemporaryDirectory() as folder:
            plan = object.__new__(Inputs)
            plan.digests = {}
            plan.root = Path(folder)
            source = trial.folder(plan.root)
            (source / "repeat").mkdir(parents=True)
            for control, name in (
                (False, f"{engine}-core.tsv"),
                (True, f"{engine}-core-direct.tsv"),
            ):
                initial = source / name
                followup = source / "repeat" / name
                initial.write_bytes(b"unit fixture")
                self.assertEqual(
                    plan.source(engine, "core", trial, direct=control), initial
                )
                followup.write_bytes(initial.read_bytes())
                with self.assertRaises(ValueError):
                    plan.source(engine, "core", trial, direct=control, repeat=True)
                followup.write_bytes(b"second test fixture")
                self.assertEqual(
                    plan.source(engine, "core", trial, direct=control, repeat=True),
                    followup,
                )

    def test_continuation_is_tied_to_a_frozen_first_sweep(self):
        args = ("ap", "v4", "123abce", ("core",), ("ap-laps",))
        for base, generator in (
            (None, "a" * 40),
            ("a" * 40, "a" * 40),
            ("a" * 40, "b" * 7),
        ):
            with self.assertRaises(ValueError):
                Candidate(*args, enrollment_commit=base, continuation_commit=generator)
        entry = Candidate(
            *args, enrollment_commit="a" * 40, continuation_commit="b" * 40
        )
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "plan.json"
            save_manifest(path, [entry])
            self.assertEqual(list(load_manifest(path)), [entry])

    def test_new_registration_order_needs_paired_baseline_and_separate_source(self):
        args = ("ap", "v4", "123abce", ("core",), ("ap-laps",))
        for base, revision in (
            (None, "a" * 40),
            ("a" * 40, "a" * 40),
            ("a" * 40, "b" * 7),
        ):
            with self.assertRaises(ValueError):
                Candidate(*args, enrollment_commit=base, deferred_commit=revision)
        entry = Candidate(*args, enrollment_commit="a" * 40, deferred_commit="b" * 40)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "plan.json"
            save_manifest(path, [entry])
            self.assertEqual(list(load_manifest(path)), [entry])

    def test_enrollment_diagnostic_requires_its_own_full_source_revision(self):
        args = ("ap", "v4", "123abce", ("core",))
        for sessions, value in (((), "a" * 40), (("ap-laps",), "wrong")):
            with self.assertRaises(ValueError):
                Candidate(*args, sessions=sessions, enrollment_commit=value)
        sample = Candidate(*args, sessions=("ap-laps",), enrollment_commit="d" * 40)
        with tempfile.TemporaryDirectory() as folder:
            save_manifest(Path(folder) / "plan.json", [sample])

    def test_gallery_diagnostics_need_tracking_and_both_source_revisions(self):
        args = ("ap", "v4", "123abce", ("core",))
        revisions = ("a" * 40, "b" * 40)
        for names, revs in (((), revisions), (("ap-laps", "ap-pairs"), ("a",))):
            with self.assertRaises(ValueError):
                Candidate(*args, sessions=names, gallery_revisions=revs)
        trial = Candidate(
            *args, sessions=("ap-laps", "ap-pairs"), gallery_revisions=revisions
        )
        with tempfile.TemporaryDirectory() as folder:
            save_manifest(Path(folder) / "plan.json", [trial])

    def test_mixed_repeat_requires_both_originals_and_an_independent_file(self):
        params = {
            "platform": "ap",
            "version": "v4",
            "commit": "abcd123",
            "studies": ("core",),
            "direct": True,
            "scale_commit": "ae7123b",
            "mixed": ("scale",),
            "repeats": ("scale",),
            "repeat_scale_mixed": True,
        }
        for key in ("mixed", "repeats"):
            with self.assertRaises(ValueError):
                Candidate(**{**params, key: ()})
        trial = Candidate(**params)
        with tempfile.TemporaryDirectory() as folder:
            plan = object.__new__(Inputs)
            plan.root = Path(folder)
            plan.digests = {}
            base = trial.folder(plan.root)
            (base / "repeat").mkdir(parents=True)
            first = base / "ap-mixed-scale.tsv"
            first.write_bytes(b"1")
            second = base / "repeat" / first.name
            second.write_bytes(b"1")
            plan.mixed_log(trial, "scale", direct=False)
            with self.assertRaises(ValueError):
                plan.mixed_log(trial, "scale", direct=False, repeat=True)
            second.write_bytes(b"2")
            self.assertEqual(
                plan.mixed_log(trial, "scale", direct=False, repeat=True), second
            )
            self.assertIn("v4/repeat/" + first.name, plan.digests)

    def test_public_plan_omits_device_folders_and_reloads_revisions(self):
        with tempfile.TemporaryDirectory() as d:
            a = Candidate(
                "ap",
                "v4",
                "abc1234",
                ("core", "third", "fourth"),
                ("ap-pairs",),
                direct=True,
                independent=("fourth",),
                scale_commit="abcdef0",
                repeats=("fourth", "scale"),
                mixed=("third", "scale"),
                repeat_scale_mixed=True,
            )
            path = Path(d) / "plan.json"
            with self.assertRaises(ValueError):
                save_manifest(
                    path, [PhoneReplay(Path(d), "abc1234", "baseline-first", "a" * 64)]
                )
            self.assertFalse(path.exists())
            save_manifest(path, [a])
            self.assertEqual([a], list(load_manifest(path)))
            self.assertNotIn(d, path.read_text())
            with self.assertRaises(FileExistsError):
                save_manifest(path, [a])

    def test_development_substitutions_require_the_original_visitor_study(self):
        args = ("ap", "v4", "acb4321", ("core", "third", "fourth"))
        for names in (("scale",), ("blind",), ("fourth",), ("third", "third")):
            with self.assertRaises(ValueError):
                Candidate(*args, direct=True, mixed=names)
        with self.assertRaises(ValueError):
            Candidate(*args, direct=True, mixed=("third",), independent=("third",))
        with self.assertRaises(ValueError):
            Candidate(*args, mixed=("third",))
        c = Candidate(
            *args, direct=True, mixed=("third", "scale"), scale_commit="dec1234"
        )
        with tempfile.TemporaryDirectory() as d:
            plan = object.__new__(Inputs)
            plan.root = Path(d)
            plan.digests = {}
            base = c.folder(plan.root)
            base.mkdir(parents=True)
            for study, control, name in [
                ("third", False, "ap-mixed.tsv"),
                ("scale", True, "ap-mixed-scale-direct.tsv.gz"),
            ]:
                with self.assertRaises(ValueError):
                    plan.mixed_log(c, study, direct=control)
                (base / name).touch()
                self.assertEqual(plan.mixed_log(c, study, direct=control), base / name)
                self.assertIn("v4/" + name, plan.digests)
            (base / "ap-mixed.tsv.gz").touch()
            with self.assertRaises(ValueError):
                plan.mixed_log(c, "third", direct=False)
            with self.assertRaises(ValueError):
                plan.mixed_log(c, "fourth", direct=False)

    def test_prior_data_cannot_be_redeclared_independent_by_a_later_candidate(self):
        a = Candidate(
            "ap", "v1", "abc1234", ("core", "holdout"), independent=("holdout",)
        )
        b = Candidate(
            "an", "v1", "abc1235", ("core", "holdout"), independent=("holdout",)
        )
        c = Candidate(
            "ap", "v2", "abc1236", ("core", "holdout", "blind"), independent=("blind",)
        )
        verify_release_order([a, b, c])
        with self.assertRaises(ValueError):
            verify_release_order([a, b, c, a])
        for group in (("core",), ("third",), ("holdout", "holdout")):
            with self.assertRaises(ValueError):
                Candidate("an", "v1", "abc1234", ("core", "holdout"), independent=group)

    def test_direct_runs_require_the_corresponding_candidate_scope(self):
        args = ("ap", "v4", "abc1234", ("core",))
        with self.assertRaises(ValueError):
            Candidate(*args, direct="false")
        with tempfile.TemporaryDirectory() as folder:
            plan = object.__new__(Inputs)
            plan.root = Path(folder)
            plan.digests = {}
            c = Candidate(*args, direct=True)
            base = c.folder(plan.root)
            base.mkdir(parents=True)
            name = "ap-core-direct.tsv"
            (base / name).write_bytes(b"direct-only")
            self.assertEqual(plan.source("ap", "core", c, direct=True), base / name)
            for candidate, key in (
                (Candidate(*args), "core"),
                (c, "scale"),
                (c, "pairs"),
                (None, "core"),
            ):
                with self.assertRaises(ValueError):
                    plan.source("ap", key, candidate, direct=True)

    def test_repeats_require_matching_first_run_and_separate_evidence(self):
        args = ("an", "v4", "abc1234", ("core", "fourth"))
        for repeats in (("core",), ("third",), ("fourth", "fourth"), ("scale",)):
            with self.assertRaises(ValueError):
                Candidate(*args, repeats=repeats)
        with_scale = Candidate(
            *args, scale_commit="edf1234", repeats=("scale", "fourth")
        )
        self.assertNotIn("scale", with_scale.independent)
        with self.assertRaises(ValueError):
            Candidate(*args, scale_commit="edf1234", independent=("scale",))
        c = Candidate(*args, repeats=("fourth",))
        with tempfile.TemporaryDirectory() as folder:
            plan = object.__new__(Inputs)
            plan.root = Path(folder)
            plan.digests = {}
            base = c.folder(plan.root)
            (base / "repeat").mkdir(parents=True)
            name = "an-fourth.tsv"
            (base / name).write_bytes(b"run1")
            (base / "repeat" / name).write_bytes(b"run1")
            self.assertEqual(plan.source("an", "fourth", c), base / name)
            with self.assertRaises(ValueError):
                plan.source("an", "fourth", c, repeat=True)
            with self.assertRaises(ValueError):
                plan.source("an", "core", c, repeat=True)
            (base / "repeat" / name).write_bytes(b"run2")
            self.assertEqual(
                plan.source("an", "fourth", c, repeat=True), base / "repeat" / name
            )
            self.assertEqual(set(plan.digests), {"v4/" + name, "v4/repeat/" + name})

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
