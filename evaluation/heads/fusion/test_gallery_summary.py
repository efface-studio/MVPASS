import tempfile
import unittest
from pathlib import Path

from admission_trace import plan
from gallery_summary import (
    ATTEMPTS,
    METHODS,
    VISIT_RANGES,
    VISITORS,
    groups,
    load_gallery,
    outcome,
)


def fixture():
    enrollments = []
    for source in ("laps-fhd", "far-fhd"):
        for key, (mm, person) in plan(source).items():
            yield f"C\t{source}\t{key}\t{mm}\tregistered\t3800\t3"
            enrollments.append((person, mm))
    for name, (arm, order, _) in groups().items():
        members = ""
        for person in sorted(ATTEMPTS, reverse=order == "descending"):
            members += person
            state = "control" if arm == "pool" else "weak"
            yield f"A\t{name}\t{person}\t{state}\t-\t{members}"
        for person, mm in enrollments:
            yield f"U\t{name}\t{members}\t{person}\t{mm}\tstrong\t{person}"
        visit = 16
        for person in VISITORS:
            state = "match\t" + person if person in members else "unknown\t-"
            for mm in VISIT_RANGES:
                for method in METHODS:
                    yield f"Q\tlaps-fhd\t{visit:05}\t{mm}\t{person}\t{name}\t{members}\t{method}\t{state}\t300"
                visit += 1
    yield "Z\t32\t24\t48"


class AdmissionGalleryTests(unittest.TestCase):
    def test_no_credit_for_low_confidence_or_missing_measurements(self):
        self.assertEqual(outcome("A", "BC", "ambiguous", "-"), "ambiguous")
        self.assertEqual(outcome("A", "BC", "incomplete", "-"), "incomplete")
        self.assertEqual(outcome("A", "BC", "unknown", "-"), "rejected")
        self.assertEqual(outcome("A", "AC", "unknown", "-"), "missed")
        self.assertEqual(outcome("A", "AC", "match", "C"), "wrong")
        self.assertEqual(outcome("A", "AC", "strong", "C", True), "wrong")
        self.assertEqual(outcome("A", "AC", "weak", "-", True), "missed")
        with self.assertRaisesRegex(ValueError, "winner outside"):
            outcome("A", "AC", "match", "B")

    def test_all_directions_and_duplicate_controls_are_required(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "all.tsv"
            rows = list(fixture())
            trace = "\n".join(rows)
            path.write_text(trace)
            galleries, decisions, duplicates, scans = load_gallery(path)
            self.assertEqual((len(galleries), len(decisions)), (24, 192))
            self.assertEqual(sum(c.total() for c in duplicates.values()), 768)
            self.assertEqual(sum(c.total() for c in scans.values()), 3456)
            for malformed, error in [
                (trace.replace("registered", "unknown", 1), "invalid capture"),
                (trace.replace("registered", "unfinished", 1), "capture/admission mismatch"),
                (trace.replace("weak", "strong", 1), "invalid overlap winner"),
                (trace.replace("review\tmatch\tA", "review\tmatch\tB", 1), "order-dependent scan"),
                (trace.replace("strong\tA", "weak\t-", 1), "order-dependent duplicate"),
                ("\n".join(rows[:-2] + rows[-1:]), "missing scan"),
                ("\n".join(rows[:-1]), "incomplete study"),
            ]:
                path.write_text(malformed)
                with self.assertRaisesRegex(ValueError, error):
                    load_gallery(path)
