"""A camera's replay slots are not the previous synthetic people."""

import unittest
from collections import Counter

from camera import CAMERAS
from fifth_specs import PEOPLE, SLOTS
from identity_split import EARLIER
from produce import visits


class FifthTests(unittest.TestCase):
    def test_new_geometry_for_every_reference_and_visit(self):
        self.assertFalse(set(EARLIER) & set(PEOPLE))
        for camera in CAMERAS:
            with self.subTest(camera=camera):
                samples = list(visits("fifth", camera))
                enrolled = [SLOTS[v.subject] for v in samples if v.mode == "reference"]
                visitors = Counter(
                    SLOTS[v.subject] for v in samples if v.mode == "probe"
                )
                self.assertEqual(enrolled, list(PEOPLE)[:6] * 2)
                self.assertEqual(visitors, {who: 4 for who in PEOPLE})
                self.assertEqual(sum(len(v.frames) for v in samples), 180)
                for v in samples:
                    self.assertTrue(
                        all(
                            len(f.people) == 1 and f.people[0].label == SLOTS[v.subject]
                            for f in v.frames
                        )
                    )
