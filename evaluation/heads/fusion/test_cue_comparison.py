import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from admission_trace import plan
from cue_comparison import preparation, verify_cameras


class CueComparisonTests(unittest.TestCase):
    def test_cpu_time_and_post_prompt_randomness_are_not_part_of_the_anchor(self):
        rows = [
            "T\tfar-fhd\t00000_0000\trgb\trgb\t0\t1\t0\t0\t-|raw=missing\tfront\t10",
            "T\tfar-fhd\t00000_0001\trgb\trgb\t67\t1\t0\t0\tprompt|raw=missing\tleft\t11",
            "T\tfar-fhd\t00000_0002\trgb\trgb\t133\t1\t0\t0\t-|raw=missing\tleft\t12",
        ]
        other = [v.replace("left", "right").replace("10", "83") for v in rows]
        self.assertEqual(list(preparation(rows)), list(preparation(other)))
        self.assertEqual(len(list(preparation(rows))), 2)
        changed = [v.replace("front", "wait") for v in rows]
        self.assertNotEqual(list(preparation(rows)), list(preparation(changed)))

    def test_includes_the_last_shared_exposure(self):
        rows = [
            f"T\tfar-fhd\t00000_{i:04}\tmesh\tcontrol\t{ms}\t1\t0\t0\t-\tfront\t10"
            for i, ms in enumerate((933, 1000, 1067))
        ]
        self.assertEqual([v[5] for v in preparation(rows)], ["933", "1000"])

    def test_cannot_substitute_the_original_trajectory_for_the_new_instruction(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "rate").mkdir()
            header = f"input\t{'a' * 64}\t{'b' * 64}\n"
            tags = [f"{k}\t{mm}\t{s}" for k, (mm, s) in plan("rate-fhd").items()]
            first = header + "".join(f"{tag}\t{'c' * 64}\n" for tag in tags)
            second = header + "".join(
                f"{tag}\t{'d' * 64}\t{'e' * 64}\t{'f' * 64}\n" for tag in tags
            )
            (root / "rate" / "proof.tsv").write_text(first)
            output = root / "proof.tsv"
            output.write_text(second)
            verify_cameras(root, root)
            output.write_text(second.replace("f" * 64, "c" * 64))
            with self.assertRaisesRegex(ValueError, "repeated trajectory"):
                verify_cameras(root, root)
            output.write_text(second.replace("b" * 64, "a" * 64))
            with self.assertRaisesRegex(ValueError, "runner"):
                verify_cameras(root, root)
