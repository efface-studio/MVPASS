import unittest
from dataclasses import replace

from motion import sequence
from traces import Clip, Step
from visit_alignment import history, shared, support


def trace():
    visit = next(c for c in sequence("fhd") if c.mm == 2000)
    steps = (Step(0, 1, -1, -1, "flat|raw=flat", "hold", 5),)
    return Clip(visit, "00019", "mesh", "paired-A-650", "A", "A", "unknown", "-", 0, steps)


def observation(index, ms, detail):
    return [
        "T",
        "laps-fhd",
        f"00019_{index:04}",
        "mesh",
        "paired-A-650",
        str(ms),
        "1",
        "-1",
        "-1",
        detail,
        "hold",
        "7",
    ]


def decision(outcome, winner, ms):
    return [
        "M",
        "laps-fhd",
        "00019",
        "mesh",
        "paired-A-650",
        "A",
        outcome,
        winner,
        str(ms),
        "A",
    ]


class AlignmentTests(unittest.TestCase):
    def test_held_frames_are_still_checked_after_a_rejection(self):
        rows = [observation(0, 0, "flat|raw=flat")]
        for n, ms in enumerate((33, 67, 100), 1):
            rows.append(observation(n, ms, "relief|raw=relief"))
        visit = history(trace(), iter([*rows, decision("match", "A", 100)]))
        self.assertEqual(support(visit), (1, 0, 0, 3))
        self.assertEqual(shared(trace(), visit), 1)
        with self.assertRaisesRegex(ValueError, "three depth"):
            support(replace(visit, history=visit.history[:-1]))
        with self.assertRaisesRegex(ValueError, "native"):
            shared(trace(), replace(visit, history=(replace(visit.history[1], ms=0),)))

    def test_incomplete_or_wrong_roster_cannot_be_success(self):
        start = observation(0, 0, "flat|raw=flat")
        with self.assertRaisesRegex(ValueError, "truncated"):
            history(trace(), iter([start, decision("unfinished", "-", 0)]))
        with self.assertRaisesRegex(ValueError, "selection"):
            history(trace(), iter([start, decision("match", "B", 0)]))
        with self.assertRaisesRegex(ValueError, "off-clock"):
            history(trace(), iter([start, observation(1, 67, "flat|raw=flat")]))
        with self.assertRaisesRegex(ValueError, "missing visit"):
            history(trace(), iter([start]))
