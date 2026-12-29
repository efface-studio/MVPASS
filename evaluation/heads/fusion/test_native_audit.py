import unittest

from native_audit import frame_decisions


def individual(raw, progress=0, at=0):
    return [
        f"T\tfar-fhd\t00001_0000\tmesh\tlight-dim\t{at}\t1\t0\t0\t-|raw={raw}\twait\t1.23\n",
        f"D\tfar-fhd\t00001_0000\tlight-dim\t{progress},0,0,0,0\n",
    ]


class NativeAuditTests(unittest.TestCase):
    def test_a_rejected_exposure_never_contributes_progress(self):
        for raw in ("flat", "sparse", "format"):
            initial = {("00001", "dim", 0): ("1", raw)}
            self.assertEqual(next(frame_decisions(individual(raw), initial))[-1], 0)
            for tick in (0, 1200):
                with self.assertRaisesRegex(ValueError, "credited rejected"):
                    list(frame_decisions(individual(raw, 1, tick), initial if tick == 0 else {}))

    def test_check_the_actual_unfiltered_capture_against_the_sensor_run(self):
        tests = {("00001", "dim", 0): ("1", "flat")}
        with self.assertRaisesRegex(ValueError, "different native"):
            list(frame_decisions(individual("subtle"), tests))
        with self.assertRaisesRegex(ValueError, "missing native"):
            list(frame_decisions([], tests))
        with self.assertRaisesRegex(ValueError, "unexpected observation"):
            list(frame_decisions(individual("flat") * 2, tests))

    def test_do_not_silently_infer_a_missing_label(self):
        for raw in ("", "plane", "ok", "flat|raw=relief"):
            with self.assertRaisesRegex(ValueError, "native evidence"):
                list(frame_decisions(individual(raw), {}))
