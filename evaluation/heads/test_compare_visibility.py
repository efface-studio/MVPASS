"""Position failures stay in their prescribed scene and size band."""

from unittest import TestCase

from compare_visibility import bucket, describe


class VisibilityTests(TestCase):
    def test_boundary(self):
        self.assertEqual(
            [bucket(w) for w in (69.99, 70, 92.99, 93, 132)],
            ["<70", "70–<93", "70–<93", "93–<132", "≥132"],
        )

    def test_miss_is_counted_before_detector(self):
        common = {"subject": "C", "condition": "example", "mm": 900, "camera": "fhd"}
        samples = [
            dict(common, task="probe", frame=f"00123_{i:04}", face_band_px=w)
            for i, w in enumerate((96.0, 92.0, 88.0))
        ]
        query = dict(
            common,
            engine="test",
            version="v1",
            visit="00123",
            verdict="incomplete",
            extracted=2,
            cohort="member",
        )
        a, b = describe([query], samples)
        self.assertEqual((a["group"], b["group"]), ("70–<93", "example"))
        self.assertEqual((a["members"], a["correct"], a["incomplete"]), (1, 0, 1))
        with self.assertRaises(ValueError):
            list(describe([dict(query, mm=1000)], samples))
