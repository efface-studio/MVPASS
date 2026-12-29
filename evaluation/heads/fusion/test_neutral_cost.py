import tempfile
import unittest
from pathlib import Path

from admission_trace import plan
from neutral_cost import compare


def synthetic():
    for key in plan("rate-fhd"):
        for slot, interval, note in ((0, 0, "neutral-window"), (1, 33, "-")):
            tag = f"{key}_{slot:04}"
            yield f"T\trate-fhd\t{tag}\tmesh\tlight-dim\t{interval}\t1\t0\t0\t{note}\twait\t40.0"
            yield f"D\trate-fhd\t{tag}\tlight-dim\t0,0,0,0,0"
        yield f"E\trate-fhd\t{key}\tlight-dim\t-\tpresentation\t-\t33\t0\t0\t0,0,0,0,0"


class NeutralCostTests(unittest.TestCase):
    def test_validate_duration_and_preserve_every_decision(self):
        with tempfile.TemporaryDirectory() as folder:
            a, b = Path(folder) / "before", Path(folder) / "after"
            text = "\n".join(synthetic()) + "\n"
            a.write_text(text, encoding="utf-8")
            b.write_text(text.replace("40.0", "20.0"), encoding="utf-8")
            rows = list(compare(a, b))
            self.assertEqual(rows[0][-4:], (32, 40, 40, 32))
            self.assertEqual(rows[1][-4:], (32, 20, 20, 0))
            self.assertEqual(rows[2][-4:], (16, 40, 40, 16))
            for changed in (
                text.replace("40.0", "nan"),
                text.replace("neutral-window", "-"),
                text.replace("presentation", "inconsistent"),
                text.replace("\t1\t0\t0\t", "\t0\t0\t0\t"),
            ):
                b.write_text(changed, encoding="utf-8")
                with self.assertRaises(ValueError):
                    list(compare(a, b))
