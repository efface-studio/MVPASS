import unittest
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

from android_gaps import gaps, recovery, reversed_replay
from decision import Query
from observations import Frame
from protocol import probe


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


def observed(complete):
    visit = probe("hd", "A", 1000, "yaw-right-35", yaw=35)
    key = ("oblique-hd", "00016")
    frame = Frame(visit, 0, 1, 80, 700, "geometry:length", False, False, None, 100)
    query = Query(visit, "hd-650", "A", "incomplete", "-", ())
    if complete:
        frame = replace(frame, phase="ok", extracted=True, pad=0.9)
        query = replace(query, reason="match", winner="A", scores=(0.9,))
    return SimpleNamespace(
        plan={key: visit},
        registrations={},
        singles={},
        pairs={},
        frames={(key[0], key[1] + "_0000"): frame},
        rosters={"hd-650": "A"},
        queries={(*key, "hd-650"): query},
    )


class AndroidOrderTests(unittest.TestCase):
    def test_replay_requires_reversed_inputs_and_identical_evidence(self):
        def emit(file, cameras, time):
            with file.open("w") as stream:
                for kind in ("ref", "arc", "probe"):
                    for cam in cameras:
                        source = f"{'arc' if kind == 'arc' else 'oblique'}-{cam}"
                        stream.write(f"F\t{source}\t{kind}\tok\t{time}\n")
                        stream.write(f"X\t{source}\t{kind}\tblocked\n")

        with TemporaryDirectory() as directory:
            first, second = Path(directory) / "a", Path(directory) / "b"
            emit(first, ("hd", "fhd"), 100)
            with self.assertRaisesRegex(ValueError, "order"):
                reversed_replay(first, first)
            emit(second, ("fhd", "hd"), 200)
            self.assertEqual(
                reversed_replay(first, second), {"events": 12, "streams": 8}
            )
            original = second.read_text()
            for value in ("blocked", "ok"):
                second.write_text(original.replace(value, "changed", 1))
                with self.assertRaisesRegex(ValueError, "replay changed"):
                    reversed_replay(first, second)


class AndroidRecoveryTests(unittest.TestCase):
    def test_new_results_need_new_features(self):
        old, new = observed(False), observed(True)
        recovered = recovery(old, new)
        self.assertEqual(recovered["recovered_frames"], {"geometry:length": 1})
        self.assertEqual(recovered["resumed_queries"]["correct"], 1)
        new.frames = old.frames
        with self.assertRaisesRegex(ValueError, "without new evidence"):
            recovery(old, new)

    def test_a_change_of_face_or_unrelated_gate_is_not_a_recovery(self):
        old, new = observed(False), observed(True)
        key, frame = next(iter(old.frames.items()))
        old.frames[key] = replace(frame, phase="landmarks")
        with self.assertRaisesRegex(ValueError, "unexpected retry"):
            recovery(old, new)
        old.frames[key] = replace(frame, faces=2)
        with self.assertRaisesRegex(ValueError, "foreground changed"):
            recovery(old, new)

    def test_time_variation_is_allowed_but_score_and_roster_changes_are_not(self):
        old, new = observed(True), observed(True)
        key, frame = next(iter(old.frames.items()))
        new.frames[key] = replace(frame, ms=120)
        self.assertEqual(recovery(old, new)["unchanged_queries"], 1)
        key, query = next(iter(old.queries.items()))
        new.queries[key] = replace(query, scores=(0.91,))
        with self.assertRaisesRegex(ValueError, "complete query changed"):
            recovery(old, new)
        new.rosters = {}
        with self.assertRaisesRegex(ValueError, "gallery changed"):
            recovery(old, new)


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
