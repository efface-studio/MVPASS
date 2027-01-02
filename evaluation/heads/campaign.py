"""Single manifest: supplemental and diagnostic reruns never enter denominators."""

import hashlib
from dataclasses import dataclass
from pathlib import Path

from evidence import Evidence
from fixtures import verified_inputs
from observations import STUDIES
from registries import validate_orders
from traces import Clip, trace

PLATFORMS = ("ap", "an")
SESSIONS = {
    "ap-rgb": ("motion", "rgb"),
    "an-motion": ("motion", "rgb"),
    "ap-short": ("short", "rgb"),
    "an-short": ("short", "rgb"),
    "ap-plane": ("motion", "plane"),
    "ap-absent": ("motion", "absent"),
    "ap-mesh": ("motion", "mesh"),
    "ap-laps": ("laps", "mesh"),
    "ap-solo": ("laps", "mesh"),
    "ap-pairs": ("laps", "mesh"),
}


@dataclass
class Campaign:
    root: Path
    digests: dict[str, str]
    stills: dict[tuple[str, str], Evidence]
    motion: dict[str, list[Clip]]
    counts: dict[str, tuple[int, ...]]

    @classmethod
    def read(cls, root: Path):
        hashes = verified_inputs(root / "inputs")

        def results(name):
            file = root / "out" / (name + ".tsv")
            with file.open("rb") as stream:
                hashes[file.name] = hashlib.file_digest(stream, "sha256").hexdigest()
            return file

        stills = {}
        for platform in PLATFORMS:
            for study in STUDIES:
                if study == "smoke":
                    continue
                e = Evidence(results(f"{platform}-{study}"), study)
                validate_orders(e)
                stills[platform, study] = e

        motion = {}
        counts = {}
        for name, (study, channel) in SESSIONS.items():
            motion[name], steps = trace(
                results(name),
                study,
                channel,
                solo=name == "ap-solo",
                paired=name == "ap-pairs",
            )
            if name == "ap-solo":
                counts = steps
        return cls(root, hashes, stills, motion, counts)
