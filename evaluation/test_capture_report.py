import pytest
from capture_report import POSITIONS, compare


def fixture(variant):
    return {
        "variant": variant,
        "thermal": [0, 0],
        "embed": [5] * 100,
        "search": [0.03] * 35,
        "load": 12,
        "rows": [
            {
                "px": w,
                "n": n,
                "mirror": m,
                "faces": 1,
                "detect": 10,
                "total": 20,
                **({"reason": "closer"} if w < 90 else {"embed": 5, "stage": "usable"}),
            }
            for w, n, m in sorted(POSITIONS)
        ],
    }


def test_rgb_counts_and_exclusions():
    a, b = fixture("before"), fixture("after")
    report = compare([a], [b])["after"]
    assert report["all"] == {"frames": 420, "single_face": 420, "usable": 300}
    assert report["width_px"][92]["original"]["usable"] == 30
    assert report["excluded"] == {"closer": 120}
    assert report["times_ms"]["through_embedding_if_usable"]["p95"] == 20
    b["rows"][20]["total"] = -1
    b["rows"][20]["detect"] = float("nan")
    with pytest.raises(ValueError):
        compare([a], [b])


def test_rejects_missing_or_duplicate_positions():
    a, b = fixture("before"), fixture("after")
    with pytest.raises(ValueError):
        compare([b], [a])
    with pytest.raises(ValueError):
        compare([a], [])
    b["rows"][-1] = b["rows"][0]
    with pytest.raises(ValueError):
        compare([a], [b])


def test_iphone_rgb_does_not_mix_models_or_legacy_runs():
    a, b = fixture("before"), fixture("after")
    device = {"platform": "ios-device", "os": "27.2.0", "model": "iPhone18,1"}
    a["runtime"] = device
    with pytest.raises(ValueError):
        compare([a], [b])
    b["runtime"] = device.copy()
    assert compare([a], [b])["runtime"] == device
    for change in (
        {"os": "27.2.1"},
        {"model": "iPad12,1"},
        {"platform": "ios-simulator"},
    ):
        b["runtime"] = {**device, **change}
        with pytest.raises(ValueError):
            compare([a], [b])


@pytest.mark.parametrize(
    "change",
    [
        {"platform": "ios-simulator"},
        {"model": "unexpected"},
        {"os": "27.2.1 extra"},
        {"serial": "extra"},
        {"model": None},
    ],
)
def test_invalid_metadata_cannot_reach_output(change):
    a, b = fixture("before"), fixture("after")
    a["runtime"] = b["runtime"] = {
        "platform": "ios-device",
        "os": "27.2.1",
        "model": "iPhone18,1",
        **change,
    }
    with pytest.raises(ValueError):
        compare([a], [b])
