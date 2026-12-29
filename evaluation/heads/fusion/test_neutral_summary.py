import tempfile
import unittest
from pathlib import Path

from admission_trace import plan
from neutral_summary import holds, same_inputs


class NeutralReplayTests(unittest.TestCase):
    def test_only_program_digest_may_differ(self):
        with tempfile.TemporaryDirectory() as folder:
            before = Path(folder) / "before"
            after = Path(folder) / "after"
            body = "".join(
                f"{visit}\t{mm}\t{who}\t{int(visit):064x}\n"
                for visit, (mm, who) in plan("rate-fhd").items()
            )
            header = f"input\t{7:064x}\t"
            before.write_text(header + f"{8:064x}\n" + body, encoding="ascii")
            current = header + f"{9:064x}\n" + body
            after.write_text(current, encoding="ascii")
            same_inputs(before, after)
            for altered in (
                current.replace(f"{7:064x}", f"{6:064x}", 1),
                current.replace(f"{1:064x}", f"{4:064x}"),
                current.replace("2000", "1500", 1),
                current + body,
            ):
                after.write_text(altered, encoding="ascii")
                with self.assertRaises(ValueError):
                    same_inputs(before, after)

    def test_withholding_is_not_progress(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "trace"
            stage = "T\trate-fhd\t00000_0000\tmesh\tlight-original\t0\t1\t0\t0\tneutral-window\n"
            record = stage + "D\trate-fhd\t00000_0000\tlight-original\t"
            source.write_text(record + "0,0,0,0,0\n", encoding="ascii")
            self.assertEqual(holds(source), {"00000": 1})
            source.write_text(record + "1,0,0,0,0\n", encoding="ascii")
            with self.assertRaisesRegex(ValueError, "veto changed"):
                holds(source)
