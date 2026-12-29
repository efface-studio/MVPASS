import unittest

from signal_changes import changes


class SignalChangesTests(unittest.TestCase):
    def test_reject_raw_or_frame_replacement(self):
        key = "00000", "original", 0
        base = {key: ("1", "uncertain", "uncertain", "uncertain")}
        with self.assertRaisesRegex(ValueError, "different frames"):
            list(changes(base, {}))
        for pair in (("1", "subtle"), ("2", "uncertain")):
            with self.assertRaisesRegex(ValueError, "different raw"):
                list(changes(base, {key: (*pair, "uncertain", "uncertain")}))

    def test_only_uncertain_raw_and_aligned_can_make_a_spatial_change(self):
        key = "00008", "backlit", 0
        for raw, prior in (
            ("flat", "uncertain"),
            ("uncertain", "flat"),
            ("sparse", "uncertain"),
            ("relief", "uncertain"),
            ("uncertain", "relief"),
        ):
            with self.assertRaisesRegex(ValueError, "changed protected"):
                list(
                    changes(
                        {key: ("1", raw, prior, prior)},
                        {key: ("1", raw, "subtle", "subtle")},
                    )
                )

    def test_later_tracking_effect_is_separate_from_the_original_frame(self):
        a = "00008", "dim", 100
        b = "00008", "dim", 167
        control = {
            a: ("1", "uncertain", "uncertain", "uncertain"),
            b: ("1", "subtle", "subtle", "subtle"),
        }
        study = {a: ("1", "uncertain", "subtle", "subtle"), b: ("1", "subtle", "subtle", "relief")}
        events = list(changes(control, study))
        self.assertEqual(events[0][-4:], ("uncertain", "subtle", "uncertain", "subtle"))
        self.assertEqual(events[1][-4:], ("subtle", "subtle", "subtle", "relief"))

    def test_native_rejection_must_end_the_temporal_streak(self):
        key = "00000", "bright", 200
        for value in ("flat", "sparse", "tooSmall", "format"):
            before = {key: ("1", value, "subtle", "relief")}
            after = {key: ("1", value, value, value)}
            self.assertEqual(len(list(changes(before, after, native_veto=True))), 1)
            for broken in (before, {key: ("1", value, value, "relief")}):
                with self.assertRaisesRegex(ValueError, "veto lost"):
                    list(changes(before, broken, native_veto=True))
        good = {key: ("1", "subtle", "subtle", "relief")}
        with self.assertRaisesRegex(ValueError, "spatial change"):
            list(changes(good, {key: ("1", "subtle", "relief", "relief")}, native_veto=True))
