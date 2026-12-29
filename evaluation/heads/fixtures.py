"""Check shared inputs across comparisons, not just each individual checksum."""

from collections.abc import Iterator
from pathlib import Path

from observations import STUDIES, check, schedule
from verify import verify


def names() -> Iterator[str]:
    for study, profiles in STUDIES.items():
        if study != "smoke":
            for profile in profiles:
                yield f"{study}-{profile}"
    yield from ("motion-fhd", "short-hd", "laps-fhd")


def shared_inputs(root: Path) -> None:
    for profile in STUDIES["extended"]:
        base = root / ("extended-" + profile)
        for (_, key), visit in schedule("extended", [profile]).items():
            if visit.mode != "reference":
                continue
            for study in ("stress", "bands"):
                if profile not in STUDIES[study]:
                    continue
                for position in range(len(visit.frames)):
                    name = f"{key}_{position:04}.jpg"
                    other = root / f"{study}-{profile}" / name
                    check(
                        (base / name).read_bytes() == other.read_bytes(),
                        f"changed control {other}",
                    )

    # Every scan and the complete first sweep are held fixed. The extra frames
    # belong only to the second enrollment sweep. Compare RGB and geometry.
    first = schedule("motion", ["fhd"])
    repeat = schedule("laps", ["fhd"])
    for (_, key), visit in first.items():
        longer = repeat["laps-fhd", key]
        check(visit.frames == longer.frames[: len(visit.frames)], "changed trajectory")
        for i in range(len(visit.frames)):
            for ext in (".jpg", ".z"):
                name = f"{key}_{i:04}{ext}"
                a, b = (root / folder / name for folder in ("motion-fhd", "laps-fhd"))
                check(a.read_bytes() == b.read_bytes(), f"changed recording {name}")


def verified_inputs(root: Path) -> dict[str, str]:
    digests = {name: verify(root / name) for name in names()}
    shared_inputs(root)
    return digests
