"""Supplementary measurements for the two rotations in the public stress test."""

from protocol import Exposure, Lighting, Placement, Pose, Visit

SUBJECTS = "ABCDGHIJ"
PROFILES = ("hd", "fhd")
TRANSFER_CAMERAS = (*PROFILES, "wide", "five", "upright", "fast")
STEPS = (20, 25, 30, 35, 40)


def sweep_references(profile):
    # No identity labels, expected poses or rendered depth enter the detector.
    # Capture all five exposures in a single direction before the other side.
    if profile not in TRANSFER_CAMERAS:
        raise ValueError("unsupported angular profile")
    for mm in (650, 1000):
        for subject in SUBJECTS:
            for sign, name in ((-1, "viewL"), (1, "viewR")):
                yield Visit(
                    "reference",
                    profile,
                    subject,
                    mm,
                    name,
                    tuple(
                        Exposure(
                            i * 100,
                            (Placement(subject, mm / 1000, Pose(sign * angle, 0)),),
                            Lighting(),
                        )
                        for i, angle in enumerate(STEPS)
                    ),
                )
