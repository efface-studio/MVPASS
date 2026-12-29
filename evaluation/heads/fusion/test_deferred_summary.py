import tempfile
import unittest
from dataclasses import replace
from pathlib import Path

from admission_trace import plan
from deferred_summary import (
    NEGATIVES,
    Replay,
    classify,
    divergence,
    grouped,
    read,
    validate_schedule,
)


def synthetic():
    labels = plan("far-fhd")
    for key in labels:
        yield key, "solo", "", "eligible", "-"
    for seed, (mm, subject) in labels.items():
        for key, (distance, other) in labels.items():
            if other == subject:
                role = "repeat" if distance == mm else "alternate"
            elif distance == mm:
                role = "other"
            else:
                continue
            yield (
                key,
                role + "-" + seed,
                subject,
                "duplicate" if other == subject else "eligible",
                subject if other == subject else "-",
            )
    for order in ("ascending", "descending"):
        groups = {}
        for key in sorted(labels, reverse=order == "descending"):
            mm, person = labels[key]
            before = groups.get(mm, "")
            yield key, order, before, "eligible", "-"
            groups[mm] = before + person
    for mode in NEGATIVES:
        for key in labels:
            yield key, "negative-" + mode, "ABCDGHIJ", "presentation", "-"


def fixture():
    for key, source, labels, verdict, chosen in synthetic():
        sensor = source[9:] if source.startswith("negative-") else "mesh"
        ready = int(sensor == "mesh")
        for frame in range(15 if ready else 1):
            tag = f"{key}_{frame:04}"
            ms = round(frame * 1000 / 15)
            steps = ",".join(str(max(0, min(3, ready * (frame + 1) - i * 3))) for i in range(5))
            yield f"T\tfar-fhd\t{tag}\t{sensor}\t{source}\t{ms}\t1\t0\t0\t-\twait\t1"
            yield f"D\tfar-fhd\t{tag}\t{source}\t{steps}"
        yield f"V\tfar-fhd\t{key}\t{source}\t{labels or '-'}\t{ms}\t{sensor}\t{ready}\t{verdict}\t{chosen}"
    yield "Z\t16\t16"


class DeferredTests(unittest.TestCase):
    def test_fresh_captures_timed_and_complete_before_identity(self):
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / "trace.tsv"
            rows = "\n".join(fixture()) + "\n"
            file.write_text(rows)
            ds, events = read(file)
            self.assertEqual(len(events), 240)
            result = grouped(ds, events)
            self.assertEqual(result[ds, 1500, "other"]["eligible_new"], 56)
            self.assertEqual(result[ds, 2000, "alternate"]["duplicate_blocked"], 8)
            self.assertEqual(result[ds, 1500, "negative-rgb"]["completed_capture"], 0)
            with self.assertRaisesRegex(ValueError, "missing baseline"):
                validate_schedule(ds, events[1:])
            file.write_text(rows.replace("\t1\teligible\t", "\t0\teligible\t", 1))
            with self.assertRaisesRegex(ValueError, "premature"):
                read(file)
            file.write_text(rows.replace("3,3,3,3,3", "3,3,3,3,2", 1))
            with self.assertRaisesRegex(ValueError, "incomplete capture"):
                read(file)

    def test_duplicate_error_direction_and_no_reset_credit(self):
        e = Replay("00000", "other-00001", "BC", "duplicate", "C", True, 1, (), False, False)
        self.assertEqual(classify(e, "A"), "wrong_duplicate")
        self.assertEqual(classify(e, "B"), "wrong_duplicate")
        self.assertEqual(classify(e, "C"), "duplicate_blocked")
        self.assertEqual(
            classify(replace(e, outcome="eligible", selected="-"), "B"), "duplicate_missed"
        )
        self.assertEqual(
            classify(replace(e, outcome="interrupted", selected="-"), "A"), "interrupted"
        )
        self.assertEqual(
            classify(replace(e, outcome="control-passed", selected="-"), "A"), "control_passed"
        )
        with self.assertRaisesRegex(ValueError, "not a member"):
            classify(replace(e, selected="A"), "A")

    def test_first_divergence_retains_direction(self):
        zero = (0,) * 5
        one = (1, 0, 0, 0, 0)
        self.assertEqual(divergence([zero, one], [zero, zero]), "front")
        self.assertEqual(divergence([one, (1, 0, 1, 0, 0)], [one, one]), "right")
        self.assertEqual(divergence([one, one], [one]), "different-length")
        self.assertEqual(divergence([one], [one]), "none")
