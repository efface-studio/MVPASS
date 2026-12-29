import tempfile
import unittest
from pathlib import Path

from admission_order import compare, replay
from admission_summary import aggregate, diagnose, summarize
from admission_trace import Attempt, load, plan, verify_plan


def event(key="00000", source="light-original", outcome="registered", before="", after="A"):
    return Attempt("far-fhd", key, source, before, outcome, after, 3800, 0, 0, (3,) * 5, "")


class AdmissionValidation(unittest.TestCase):
    def test_entire_expected_matrix_must_be_present(self):
        samples = [event(k, after=subject) for k, (_, subject) in plan("far-fhd").items()]
        verify_plan(samples, {})
        with self.assertRaisesRegex(ValueError, "coverage"):
            verify_plan(samples[:-1], {})
        with self.assertRaisesRegex(ValueError, "duplicate"):
            verify_plan([*samples, samples[0]], {})
        with self.assertRaisesRegex(ValueError, "identity"):
            verify_plan([event(after="B"), *samples[1:]], {})
        with self.assertRaisesRegex(ValueError, "matrix"):
            verify_plan(samples, {("00000", "00000"): None})

    def test_check_each_counter_and_reject_unfinished_clips(self):
        trace = (
            "T\tfar-fhd\t00000_0000\tmesh\tlight-original\t0\t1\t0\t0\t-\tstart\t23.0\n"
            "D\tfar-fhd\t00000_0000\tlight-original\t1,0,0,0,0\n"
            "T\tfar-fhd\t00000_0001\tmesh\tlight-original\t67\t1\t0\t0\t-\treset\t20.0\n"
            "D\tfar-fhd\t00000_0001\tlight-original\t0,0,0,0,0\n"
            "E\tfar-fhd\t00000\tlight-original\t-\tunfinished\t-\t67\t1\t1\t0,0,0,0,0\n"
        )
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "trial.tsv"
            for bad, error in [
                (trace, "truncated attempt"),
                (trace.replace("\t67\t1\t1", "\t67\t0\t1"), "progress"),
                (trace.replace("_0001", "_0002"), "nonmonotonic"),
                (trace.replace("mesh", "plane"), "sensor"),
                (trace.split("E\tfar")[0], "truncated trace"),
                (trace.replace("\t67\t", "\t68\t"), "interval"),
            ]:
                path.write_text(bad, encoding="utf-8")
                with self.assertRaisesRegex(ValueError, error):
                    load(path)

    def test_known_negative_fixture_is_never_registration_success(self):
        rows = []
        for key in plan("rate-fhd"):
            for i in range(163):
                tag = f"{key}_{i:04}"
                rows.append(
                    f"T\trate-fhd\t{tag}\tplane\tnegative-plane\t{round(1000 * i / 30)}"
                    "\t1\t0\t0\t-\twait\t20.0"
                )
                rows.append(f"D\trate-fhd\t{tag}\tnegative-plane\t0,0,0,0,0")
            rows.append(
                f"E\trate-fhd\t{key}\tnegative-plane\t-\tunfinished\t-\t5400\t0\t0\t0,0,0,0,0"
            )
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "plane.tsv"
            path.write_text("\n".join(rows), encoding="utf-8")
            totals, _, _ = summarize([("candidate", path)])
            stats = aggregate(totals["rate-fhd", "candidate", "negative-plane"])
            self.assertEqual(stats[:5], [16, 0, 0, 0, 16])
            self.assertEqual(stats[-2:], ["", ""])
            with self.assertRaisesRegex(ValueError, "duplicate input"):
                summarize([("candidate", path), ("candidate", path)])


class EnrollmentOverlap(unittest.TestCase):
    def test_mutual_match_and_unseen_pair_consistency(self):
        strong = ((1,) * 25, (1,) * 25, (1,) * 5, (1,) * 5)
        weak = ((0,) * 25, (0,) * 25, (0,) * 5, (0,) * 5)
        matrix = {(x, y): strong for x in "abc" for y in "abc"}
        self.assertEqual(compare("a", ["b"], matrix), ("strong-overlap", "b"))
        self.assertEqual(compare("a", ["b", "c"], matrix), ("ambiguous", None))
        matrix["a", "b"] = weak
        self.assertEqual(compare("a", ["b"], matrix), ("ambiguous", None))
        matrix["b", "a"] = weak
        self.assertEqual(compare("a", ["b"], matrix), ("low-overlap", None))
        self.assertEqual(compare("z", ["a"], matrix), ("incomplete", None))

    def test_order_controls_preserve_denominators_even_when_nothing_is_complete(self):
        rows = list(replay("far-fhd", {}))
        self.assertEqual(len(rows), 12)
        for _, _, _, scenario, size, low, strong, held, incomplete, wrong in rows:
            self.assertEqual(size, 8 if scenario == "new" else 0)
            self.assertEqual(size, incomplete)
            self.assertEqual(low + strong + held + wrong, 0)

    def test_strong_overlap_requires_all_five_supported_views(self):
        strong = ((1,) * 25, (1,) * 25, (1,) * 5, (1,) * 5)
        matrix = {("a", "a"): strong, ("b", "b"): strong, ("a", "b"): strong}
        self.assertEqual(diagnose(matrix, "a", "b"), (True, "strong-overlap"))
        matrix["a", "b"] = (strong[0], strong[1], (0.5, 1, 1, 1, 1), strong[3])
        self.assertEqual(diagnose(matrix, "a", "b"), (True, "ambiguous"))
        matrix["a", "b"] = ((0.45,) + (0,) * 24, (0.2,) * 25, (0.2,) * 5, (0.2,) * 5)
        self.assertEqual(diagnose(matrix, "a", "b"), (True, "low-overlap"))
        matrix["a", "b"] = ((0.8,) + (0,) * 24, (0.2,) * 25, (0.2,) * 5, (0.2,) * 5)
        self.assertEqual(diagnose(matrix, "a", "b"), (True, "ambiguous"))
