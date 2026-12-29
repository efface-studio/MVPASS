import unittest
from types import SimpleNamespace

from android_gaps import gaps


def sample(*phases):
    key = ("oblique-hd", "00010")
    replay = SimpleNamespace(
        plan={
            key: SimpleNamespace(
                mode="probe", profile="hd", mm=2000, condition="yaw-left-35"
            )
        },
        frames={},
        rosters=("first", "second"),
        queries={},
    )
    for i, phase in enumerate(phases):
        replay.frames[key[0], f"{key[1]}_{i:04}"] = SimpleNamespace(
            faces=int(phase != "none"), phase=phase, extracted=phase == "ok"
        )
    for name in replay.rosters:
        replay.queries[*key, name] = SimpleNamespace(
            reason="ambiguous" if set(phases) == {"ok"} else "incomplete"
        )
    return replay


class AndroidGapTests(unittest.TestCase):
    def test_repeated_failure_counts_once_per_visit(self):
        result = gaps(sample("geometry:length", "ok", "geometry:length"))
        stage = result["affected"]["geometry:length"]
        self.assertEqual(stage["failed_frames"], 2)
        self.assertEqual(stage["incomplete_visits"], 1)
        self.assertEqual(stage["incomplete_queries"], 2)
        self.assertEqual(stage["detected"], 3)
        slot = "hd/2000/yaw-left-35/geometry:length"
        self.assertEqual(result["affected_by_condition"][slot], stage)

    def test_multiple_causes_do_not_duplicate_visits(self):
        result = gaps(sample("none", "landmarks", "ok"))
        self.assertEqual(list(result["affected"]), ["landmarks+none"])
        self.assertEqual(result["total"]["detected"], 2)
        self.assertEqual(result["total"]["incomplete_visits"], 1)

    def test_ambiguous_with_complete_evidence_is_separate(self):
        replay = sample("ok", "ok", "ok")
        self.assertFalse(gaps(replay)["affected"])
        next(iter(replay.queries.values())).reason = "incomplete"
        with self.assertRaises(ValueError):
            gaps(replay)
