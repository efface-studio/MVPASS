import unittest
from dataclasses import replace

from camera import CAMERAS
from continue_replay import compare, continuation, prefix
from motion import repeat_sweep
from range_replay import visits


class ContinuationTests(unittest.TestCase):
    def test_random_rgb_prompts_are_fresh_negative_trials(self):
        ask = ["T", "00000_0002", "rgb", "negative-rgb", "133", "1", "16", "0", "prompt"]
        end = ["E", "00000", "negative-rgb", "-", "unfinished"]
        before = [ask + ["left"], end]
        compare(before, [ask + ["right"], end])
        with self.assertRaisesRegex(ValueError, "preparation"):
            compare(before, [["T", "00000_0001", *ask[2:], "left"], end])
        with self.assertRaisesRegex(ValueError, "sensor changed"):
            compare(before, [ask + ["left"], ["E", "00000", "light-original"]])

    def test_native_samples_match_the_original_second_lap(self):
        for clip in visits("control", (1500, 2000)):
            tail = list(continuation(clip))
            self.assertEqual(len(tail), 144)
            self.assertEqual(tail[-1].ms, 10200)
            for n, step in enumerate(tail, 163):
                self.assertEqual(step.ms, CAMERAS["fhd"].stamp(n))
                self.assertEqual(len(step.people), 1)
                subject = step.people[0]
                self.assertEqual(subject.label, clip.subject)
                self.assertEqual(subject.pose, repeat_sweep(step.ms / 1000))
                self.assertLessEqual(abs(subject.distance - clip.mm / 1000), 0.0041)
            with self.assertRaisesRegex(ValueError, "wrong prefix"):
                list(continuation(replace(clip, frames=clip.frames[1:])))

    def test_incomplete_prefix_must_match_and_finished_capture_cannot_change(self):
        t = "T\tfar-fhd\t00000_0000\tmesh\tlight-original\t0\t1\t0\t0\t-\tfront\t8.1\n"
        d = "D\tfar-fhd\t00000_0000\tlight-original\t0,0,0,0,0\n"
        e = "E\tfar-fhd\t00000\tlight-original\t-\tunfinished\t-\t5400\t0\t0\t0,0,0,0,0\n"
        # The extra trace row is illustrative. The full trace validator
        # separately checks sequence numbers, directions and timestamps.
        before = prefix(t + d + e, "00000")
        extra = (t + d + t + d + e).replace("8.1", "29.3").replace("far-fhd", "far-laps-fhd")
        compare(before, prefix(extra, "00000"))
        with self.assertRaisesRegex(ValueError, "prefix changed"):
            compare(before, prefix(extra.replace("front", "near", 1), "00000"))
        with self.assertRaisesRegex(ValueError, "already terminal"):
            compare(prefix(t + d + e.replace("unfinished", "registered"), "00000"), before)
