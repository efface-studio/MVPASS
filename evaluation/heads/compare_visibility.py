"""Describe hard inputs without dropping visits missed by the face detector."""

from collections import defaultdict
from statistics import median

from observations import check, unique


def bucket(width):
    if width < 70:
        return "<70"
    if width < 93:
        return "70–<93"
    return "93–<132" if width < 132 else "≥132"


def describe(visits, frames):
    index = {}
    for frame in frames:
        if frame["task"] == "probe":
            unique(index, (frame["camera"], frame["frame"]), frame)

    groups = defaultdict(list)
    for item in visits:
        group = [index[item["camera"], f"{item['visit']}_{i:04}"] for i in range(3)]
        check(
            all(
                row[k] == item[k]
                for row in group
                for k in ("subject", "condition", "mm")
            ),
            "mismatched geometry",
        )
        size = median(row["face_band_px"] for row in group)
        key = (item["engine"], item["version"])
        for axis, name in (("projection", bucket(size)), ("scene", item["condition"])):
            groups[*key, axis, name].append(item)
    for (engine, version, axis, name), rows in groups.items():
        members = [r for r in rows if r["cohort"] == "member"]
        others = [r for r in rows if r["cohort"] != "member"]
        yield {
            "engine": engine,
            "version": version,
            "axis": axis,
            "group": name,
            "visits": len(rows),
            "members": len(members),
            "nonmembers": len(others),
            "correct": sum(v["verdict"] == "correct" for v in members),
            "explicit_unknown": sum(v["verdict"] == "explicit_unknown" for v in others),
            "extracted": sum(v["extracted"] for v in rows),
            "incomplete": sum(v["verdict"] == "incomplete" for v in rows),
            "ambiguous": sum(v["verdict"] in ("changed", "ambiguous") for v in rows),
            "blocked": sum(
                v["verdict"] in ("false_selection", "wrong_identity") for v in rows
            ),
        }
