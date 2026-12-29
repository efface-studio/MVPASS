"""Supplementary, disclosed gallery-size study on previously used lighting."""

from blind import expose
from protocol import references

SENSORS = ("hd", "fhd", "wide")
CANDIDATES = "DABCGHIJKLMNPQO"
SUBJECTS = "ABCDEFGHIJKLMNOPQR"
SIZES = (1, 2, 3, 6, 10, 15)
METHODS = ("seq", "rev", "pool", "back")


def scale(profile):
    if profile not in SENSORS:
        raise ValueError("unsupported scaling sensor")
    for v in references(profile, CANDIDATES):
        if v.mm == 650:
            yield v
    for v in expose(profile, SUBJECTS):
        if v.condition in ("control", "glasses", "backlight", "dim"):
            yield v
