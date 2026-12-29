"""Expose a distinct namespace for each independent cohort of 3D subjects."""

import re

from observations import check

PERSON = {
    "subject",
    "reference",
    "selected",
    "winner",
    "direct_selected",
    "candidate_selected",
    "first_winner",
    "repeat_winner",
}
GALLERY = {
    "ids",
    "roster",
    "before_gallery",
    "after_gallery",
    "first_ids",
    "repeat_ids",
}


def renamed(row, names):
    """Translate one-letter replay slots only after all truth judgments are final."""
    out = dict(row)
    for key, value in row.items():
        if value is None or value == "-":
            continue
        if key in PERSON:
            out[key] = names[value]
        elif key in GALLERY:
            out[key] = "·".join(names[person] for person in value)
        elif key == "source" and value.startswith("single-"):
            _, subject, source = value.split("-", 2)
            out[key] = f"single-{names[subject]}-{source}"
    return out


def separate(tables, study, names):
    check(
        names
        and len(names) == len(set(names.values()))
        and all(
            re.fullmatch(r"[A-Z]", slot) and re.fullmatch(r"[A-Z][0-9]{3,4}", alias)
            for slot, alias in names.items()
        ),
        "invalid public identity mapping",
    )
    for rows in tables.values():
        for i, row in enumerate(rows):
            if row.get("study") == study:
                rows[i] = renamed(row, names)
