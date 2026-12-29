import unittest

from prompt_coverage import first_action
from render import Pose

REST = "정면을 바라봐 주세요"
EYES = "두 눈을 잠깐 감았다 떠 주세요"
MOUTH = "입을 살짝 벌렸다 닫아 주세요"
LEFT = "고개를 왼쪽으로 돌리고 기다려 주세요"


class CoverageTests(unittest.TestCase):
    def test_hints_are_outputs(self):
        self.assertEqual(first_action([EYES], [Pose(blink=1)]), ("eyes", 0, 0, 0, 0))
        self.assertEqual(
            first_action([EYES, REST], [Pose(), Pose(blink=1)]), ("eyes", 1, 1, 1, 1)
        )

    def test_unrelated_later_motion(self):
        self.assertEqual(
            first_action([MOUTH, REST, EYES], [Pose(), Pose(smile=1), Pose(jaw=1)]),
            ("mouth", 1, 1, 0, 0),
        )

    def test_orientation(self):
        self.assertEqual(
            first_action([LEFT, LEFT], [Pose(), Pose(yaw=15)]), ("left", 0, 1, 0, 1)
        )
        self.assertEqual(
            first_action([LEFT, LEFT], [Pose(), Pose(yaw=-4)]), ("left", 0, 0, 0, 0)
        )

    def test_no_instruction_or_unexpected_trace(self):
        self.assertEqual(
            first_action([REST], [Pose()]), ("none", None, None, None, None)
        )
        with self.assertRaises(ValueError):
            first_action([EYES], [])
        with self.assertRaises(ValueError):
            first_action(["?"], [Pose()])
