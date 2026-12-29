import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from split_trace import split

FRAME = "F\tthird-hd\t00012_0000\t1\t307\t960\tok\t1\t1\t1.00000\t31.0\n"
DIRECT = "D\tthird-hd\t00012\thd-650\tCA\tambiguous\t-\t0.50000,0.45000\n"
SUPPORTED = "Q\tthird-hd\t00012\thd-650\tCA\tmatch\tC\t0.89000,0.45000\n"
DROP = "X\tthird-hd\t00012\t00014\t2\thd-650\tCA\tchanged\t-\n"
RIVAL = "Y\tthird-hd\t00012\t00014\t2\thd-650\tCA\tmatch\tC\n"
TOTAL = "Z\t1\t1\t1\n"


class SplitTests(unittest.TestCase):
    def test_distinguish_evidence_and_never_replace_a_result(self):
        with TemporaryDirectory() as here:
            source, dest = Path(here) / "raw", Path(here) / "result"
            source.write_text(FRAME + DROP + RIVAL + DIRECT + SUPPORTED + TOTAL)
            self.assertEqual(split(source, dest, "third", audit=True), (1, 1, 1))
            self.assertEqual((dest / "ap-third.tsv").read_text(), FRAME + SUPPORTED)
            self.assertEqual((dest / "ap-third-direct.tsv").read_text(), FRAME + "Q" + DIRECT[1:])
            self.assertEqual((dest / "ap-mixed.tsv").read_text(), DROP)
            self.assertEqual((dest / "ap-mixed-direct.tsv").read_text(), "X" + RIVAL[1:])
            self.assertEqual((dest / "order-third.tsv").read_text(), TOTAL)
            with self.assertRaises(FileExistsError):
                split(source, dest, "third", audit=True)

    def test_cannot_publish_missing_or_swapped_trials(self):
        with TemporaryDirectory() as here:
            source, dest = Path(here) / "raw", Path(here) / "result"
            for trace, audit in [
                (FRAME + SUPPORTED, False),
                (FRAME + DIRECT + SUPPORTED.replace("CA", "AC"), False),
                (FRAME + DIRECT + SUPPORTED + DROP + RIVAL, True),
                (FRAME + DIRECT + SUPPORTED + TOTAL, True),
                (FRAME + DIRECT + SUPPORTED[:-1], False),
                (FRAME + DIRECT + SUPPORTED + DROP + RIVAL + TOTAL, False),
            ]:
                source.write_text(trace)
                with self.assertRaises(ValueError):
                    split(source, dest, "third", audit=audit)
                self.assertFalse(dest.exists())
            source.write_text(FRAME + DIRECT + SUPPORTED)
            self.assertEqual(split(source, dest, "third"), (1, 1, 0))
