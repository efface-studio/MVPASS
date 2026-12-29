"""Input-only parameters for ten entirely new simulated head identities.

The letter in frames.tsv is a local protocol slot. No previous 3D subject or
texture is assigned to the slot, including during the five enrollment views.
"""

from hashlib import sha256

SEED = "full-cohort-split/448/five"
# Hold out geometric and skin parameters for every participant. Blend compatible
# UV layouts before rasterizing; don't edit the generated photographs afterward.
PEOPLE = {
    # two atlas names, second weight, maturity, eye separation mm, hair, brow, eyes
    "N501": (
        "young_african_female",
        "middleage_african_female",
        0.19,
        0.12,
        62.2,
        "braid01",
        4,
        "brown",
    ),
    "N502": (
        "middleage_asian_male",
        "old_asian_male",
        0.25,
        0.58,
        65.1,
        "short01",
        2,
        "brownlight",
    ),
    "N503": (
        "young_caucasian_female",
        "young_caucasian_female2",
        0.65,
        0.20,
        58.9,
        "long01",
        3,
        "grey",
    ),
    "N504": (
        "young_asian_female",
        "middleage_asian_female",
        0.39,
        0.25,
        63.8,
        "ponytail01",
        2,
        "brown",
    ),
    "N505": (
        "middleage_caucasian_male",
        "old_caucasian_male",
        0.65,
        0.78,
        66.1,
        "short04",
        1,
        "grey",
    ),
    "N506": (
        "young_african_male",
        "middleage_african_male",
        0.71,
        0.38,
        67.3,
        "short02",
        5,
        "brown",
    ),
    "N507": (
        "middleage_asian_female",
        "old_asian_female",
        0.51,
        0.69,
        59.7,
        "braid01",
        3,
        "brownlight",
    ),
    "N508": (
        "young_caucasian_male",
        "young_caucasian_male2",
        0.35,
        0.16,
        62.1,
        "short02",
        4,
        "grey",
    ),
    "N509": (
        "middleage_african_female",
        "old_african_female",
        0.21,
        0.56,
        61.3,
        "long01",
        2,
        "brown",
    ),
    "N510": (
        "young_asian_male",
        "middleage_asian_male",
        0.32,
        0.22,
        64.6,
        "short04",
        5,
        "brownlight",
    ),
}
SLOTS = dict(zip("BCHITGEFKL", PEOPLE, strict=True))

# Draw one morph from each family. Select once, before rendering and extraction.
PARTS = (
    (
        "head-round",
        "head-diamond",
        "head-oval",
        "head-square",
        "head-triangular",
        "head-rectangular",
    ),
    (
        "chin-height-incr",
        "chin-height-decr",
        "chin-triangle",
        "chin-width-incr",
        "chin-width-decr",
    ),
    (
        "eye-height2-incr",
        "eye-height2-decr",
        "eye-corner1-up",
        "eye-corner2-down",
        "eye-corner2-up",
    ),
    ("cheek-bones-incr", "cheek-volume-incr", "cheek-volume-decr", "cheek-inner-decr"),
    ("nose-curve-convex", "nose-curve-concave", "nose-point-up", "nose-point-down"),
    ("nose-scale-horiz-incr", "nose-scale-horiz-decr", "nose-nostrils-width-incr"),
    (
        "mouth-scale-vert-decr",
        "mouth-scale-vert-incr",
        "mouth-scale-horiz-incr",
        "mouth-scale-horiz-decr",
    ),
    ("eyebrows-angle-down", "eyebrows-trans-down", "eyebrows-trans-up"),
)


def traits(label):
    seed = sha256(f"{SEED}/{label}".encode()).digest()
    return {
        choices[seed[2 * i] % len(choices)]: (15 + seed[2 * i + 1] % 21) / 100
        for i, choices in enumerate(PARTS)
    }
