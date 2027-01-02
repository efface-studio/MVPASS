"""The control never promotes a mixed identity to a valid authentication."""

import gzip
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace as Item

from compare_mixed import summary
from mixed_tracks import MixedPlan, scene_type, state


def observations():
    plan = {}
    frames = {}
    scene = tuple(Item(ms=i * 100, people=("synthetic",)) for i in range(3))
    for label, tag in (("A", "00001"), ("B", "00002")):
        plan["third-hd", tag] = Item(
            profile="hd",
            mode="probe",
            mm=1400,
            subject=label,
            condition="control",
            frames=scene,
        )
        for i in range(3):
            frames["third-hd", f"{tag}_{i:04}"] = Item(extracted=True)
    return Item(plan=plan, frames=frames, rosters={"hd-650": "A", "fhd-650": "B"})


def sample(held="changed"):
    return [
        f"X\tthird-hd\t{first:05}\t{3 - first:05}\t{i}\thd-650\tA\t{held}\t-\n"
        for first in (1, 2)
        for i in range(3)
    ]


class NegativeTracks(unittest.TestCase):
    def read(self, rows, *, e=None, zipped=False):
        with TemporaryDirectory() as d:
            f = Path(d) / ("s.tsv.gz" if zipped else "s.tsv")
            data = "".join(rows).encode()
            f.write_bytes(gzip.compress(data) if zipped else data)
            return MixedPlan(e or observations(), "third").read(f)

    def test_order_agnostic_and_directional(self):
        rows = sample()
        rows[0] = rows[0].replace("changed\t-", "match\tA")
        a = self.read(rows)
        self.assertEqual(a, self.read(reversed(rows), zipped=True))
        self.assertEqual(list(map(state, a)), ["match"] + ["changed"] * 5)
        self.assertEqual(chr(a[0]), "A")

    def test_no_duplicates_substitutions_or_missing_evidence(self):
        rows = sample()
        for bad in (rows[:-1], rows + [rows[-1]], rows[:1] + rows[:-1], []):
            with self.assertRaises(ValueError):
                self.read(bad)
        for old, new in (
            ("X", "Q"),
            ("hd-650", "fhd-650"),
            ("A", "B"),
            ("00002", "00001"),
            ("\t0\t", "\t3\t"),
            ("changed", "incomplete"),
            ("changed", "empty"),
            ("changed", "match"),
            ("changed\t-", "match\tB"),
            ("changed\t-", "changed\tA"),
        ):
            with self.subTest(new=new), self.assertRaises(ValueError):
                self.read([rows[0].replace(old, new)] + rows[1:])

    def test_missing_observation_blocks_both_orders_for_all_frames(self):
        e = observations()
        e.frames["third-hd", "00002_0001"].extracted = False
        with self.assertRaises(ValueError):
            self.read(sample(), e=e)
        self.assertEqual(
            list(map(state, self.read(sample("incomplete"), e=e))), ["incomplete"] * 6
        )

    def test_any_selection_is_unsafe_even_if_it_matches_the_recipient(self):
        e = observations()
        e.rosters["reverse-hd-650"] = "ABC"
        plan = MixedPlan(e, "third")
        held = self.read(sample()) * 2
        before = held.copy()
        after = held.copy()
        before[1] = before[2] = ord("A")
        after[0] = ord("A")
        after[1] = ord("B")
        after[3] = ord("C")
        counts, groups, examples = summary(plan, before, after)
        self.assertEqual((counts["tracks"], counts["total"], len(groups)), (6, 12, 6))
        self.assertEqual(
            (counts["unsafe"], counts["blocked"], len(examples)), (2, 3, 3)
        )
        self.assertEqual(
            (counts["prevented"], counts["introduced"], counts["changed"]), (1, 2, 9)
        )
        self.assertEqual(
            [case["role"] for case in examples], ["recipient", "donor", "other"]
        )

    def test_incomplete_is_not_an_explicit_rejection(self):
        e = observations()
        e.frames["third-hd", "00001_0002"].extracted = False
        results = self.read(sample("incomplete"), e=e)
        counts, _, _ = summary(MixedPlan(e, "third"), results, results)
        self.assertEqual(
            (counts["incomplete"], counts["unknown"], counts["with_features"]),
            (6, 0, 0),
        )

    def test_stress_crowd_scope_comes_from_rendered_depth_and_subject(self):
        front = Item(label="A", distance=1.0)
        rear = Item(label="B", distance=1.8)
        scene = Item(
            subject="A", condition="pair-left", frames=[Item(people=(front, rear))]
        )
        self.assertEqual(scene_type("stress", scene), "foreground")
        with self.assertRaises(ValueError):
            scene_type("third", scene)
        scene.condition = "tie-left"
        with self.assertRaises(ValueError):
            scene_type("stress", scene)
        rear.distance = 1.0
        self.assertEqual(scene_type("stress", scene), "tie")
        scene.subject = "B"
        with self.assertRaises(ValueError):
            scene_type("stress", scene)

    def test_split_crowds_do_not_inflate_single_person_coverage(self):
        old = observations()
        e = Item(plan={}, frames={}, rosters=old.rosters)
        for n, label in enumerate(("A", "B")):
            visit = old.plan["third-hd", f"{n + 1:05}"]
            for i, (condition, depths) in enumerate(
                (
                    ("control", [1.0]),
                    ("pair-right", [1.0, 1.8]),
                    ("tie-left", [1.0, 1.0]),
                )
            ):
                tag = f"{n * 3 + i:05}"
                frames = tuple(
                    Item(
                        ms=f.ms,
                        people=[
                            Item(label=label if j == 0 else "C", distance=d)
                            for j, d in enumerate(depths)
                        ],
                    )
                    for f in visit.frames
                )
                e.plan["stress-hd", tag] = Item(
                    **{**vars(visit), "condition": condition, "frames": frames}
                )
                for j in range(len(frames)):
                    e.frames["stress-hd", f"{tag}_{j:04}"] = Item(extracted=True)
        plan = MixedPlan(e, "stress")
        votes = bytearray([ord("A")] * plan.size)
        counts = [
            summary(plan, votes, votes, scene=s)[0]
            for s in ("single", "foreground", "tie")
        ]
        self.assertEqual([r["blocked"] for r in counts], [6, 6, 6])
        self.assertEqual(sum(r["total"] for r in counts), plan.size)

    def test_no_undeclared_people_or_fresh_sets(self):
        e = observations()
        for study in ("fourth", "fifth", "stress"):
            with self.assertRaises(ValueError):
                MixedPlan(e, study)
        e.plan["third-hd", "00002"].mm = 1600
        with self.assertRaises(ValueError):
            MixedPlan(e, "third")


if __name__ == "__main__":
    unittest.main()
