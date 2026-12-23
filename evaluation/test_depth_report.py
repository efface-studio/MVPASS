"""Bookkeeping tests for the mathematical depth workload, without device data."""

import pytest
from depth_report import NOISE, SHAPES, SPANS, grid, summarize


def series(variant):
    return {
        f"{shape}/{span}/{mm}": {
            "attempts": 240,
            "frames": 2880,
            "ready": 0,
            "extracted": 0,
            "completed": 0,
        }
        for shape in SHAPES
        for span in SPANS[variant]
        for mm in NOISE
    }


@pytest.mark.parametrize("variant", SPANS)
def test_depth_counts_and_controls(variant):
    data = series(variant)
    span = SPANS[variant][0]
    counts = {"ready": 4, "extracted": 3, "completed": 1}
    data[f"oval/{span}/2"].update(counts)
    result = summarize(data, variant)
    assert result["by_shape"]["oval"]["attempts"] == 3600
    assert result["oval_by_noise_mm"]["2"]["completed"] == 1
    assert result["oval_by_noise_mm"]["2"]["attempts"] == 720
    with pytest.raises(ValueError):
        summarize(data, "alternate" if variant == "default" else "default")
    data[f"plane/{span}/2"].update(counts)
    with pytest.raises(ValueError, match="대조군"):
        summarize(data, variant)


@pytest.mark.parametrize(
    "patch", [{"completed": 1}, {"attempts": 239}, {"ready": True}, {"frames": -1}]
)
def test_inconsistent_counts(patch):
    rows = series("default")
    rows["oval/9.3/1"].update(patch)
    with pytest.raises(ValueError):
        summarize(rows, "default")


def test_grid_requires_all_angles_and_no_passed_planes():
    data = {
        "source": "simulated_depth_only",
        "plane_frames": 37800,
        "confirmed": 0,
        "immediate": 0,
        "weak": 0,
        "rows": [
            {"range": d, "yaw": y, "attempts": 60, "passed": 0, "eyes_px": 14}
            for d in (0.5, 1, 1.5, 2)
            for y in (-30, 0, 30)
        ],
    }
    assert grid(data) == data
    with pytest.raises(ValueError):
        grid({**data, "confirmed": 1})
    with pytest.raises(ValueError):
        grid({**data, "rows": data["rows"][:-1]})
    with pytest.raises(ValueError):
        grid({**data, "rows": data["rows"] + [data["rows"][0]]})
